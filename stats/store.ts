// The stats on the server: one row per response, and each session's request under way (in memory: a restart ends it).

import {
	bool,
	eq,
	type FacetHost,
	gte,
	int,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import {
	GlobalCompaction,
	LiveResponse,
	RESPONSE_FIELDS,
	Report,
	ReportRequest,
	ResponseRow,
	TOOL_SPAN_FIELDS,
	ToolRound,
	ToolSpanRow,
} from "./contract.ts";
import { reportOf } from "./figures.ts";
import { statsPlugin } from "./plugin.ts";

export const StatsStore = statsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		responses: queries(ResponseRow, { ofSession: obj({ session: SessionId }) }),
		toolSpans: queries(ToolSpanRow, { ofSession: obj({ session: SessionId }) }),
		/** Moves with each recorded response or tool round. */
		revision: int(),
		/** Global default compaction policy (`null` = Pi Durable default). */
		compactionDefault: union([GlobalCompaction, nul()]),
		setCompactionDefault: method(obj({ value: union([GlobalCompaction, nul()]) }), union([GlobalCompaction, nul()])),
		record: method(ResponseRow),
		tools: method(obj({ session: SessionId, round: ToolRound })),
		report: method(ReportRequest, Report),
	},
});

/** One session's request under way. */
export const LiveBoard = statsPlugin.local("live-board", {
	version: 1,
	params: { session: SessionId },
	members: {
		live: union([LiveResponse, nul()]),
		put: method(obj({ live: union([LiveResponse, nul()]) })),
	},
});

/** `by_session`: a session's responses, oldest first; `by_time`: a report's range. */
const Responses = statsPlugin.table("responses", {
	version: 1,
	columns: RESPONSE_FIELDS,
	key: ["id"],
	indexes: { by_session: ["session", "at"], by_time: ["at"] },
});

const EVERY = Object.keys(RESPONSE_FIELDS) as (keyof ResponseRow)[];

/** Slowest tool spans per response (no args/outputs/secrets). Separate table keeps `responses` migration-free. */
const ToolSpans = statsPlugin.table("tool-spans", {
	version: 1,
	columns: TOOL_SPAN_FIELDS,
	key: ["id"],
	indexes: { by_session: ["session", "at"] },
});

const EVERY_SPAN = Object.keys(TOOL_SPAN_FIELDS) as (keyof ToolSpanRow)[];

const COMPACTION_KEY = "global";

/** Separate 1-row table for Pi-wide default compaction settings (migration-free). */
const CompactionDefaultsTable = statsPlugin.table("compaction-defaults", {
	version: 1,
	columns: {
		id: str(),
		enabled: bool(),
		reserveTokens: int(),
		keepRecentTokens: int(),
	},
	key: ["id"],
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(StatsStore, (_params, self) => {
		const responses = self.table(Responses);
		const toolSpans = self.table(ToolSpans);
		const compactionTable = self.table(CompactionDefaultsTable);
		const revision = self.writable(0);
		const compactionDefault = self.writable<GlobalCompaction | null>(null);
		const moved = () => revision.set(revision.value + 1);
		self.open(
			async (ctx) => {
				const saved = await self.tx((tx) => tx.get(compactionTable, { id: COMPACTION_KEY }), ctx);
				if (saved !== undefined) {
					compactionDefault.set({
						enabled: saved.enabled,
						reserveTokens: saved.reserveTokens,
						keepRecentTokens: saved.keepRecentTokens,
					});
				}
			},
			() => {},
		);
		return {
			responses: self.queries(
				responses,
				{ map: (row) => row, reads: EVERY },
				{
					ofSession: ({ session }: { session: SessionId }) =>
						query(Responses)
							.where((row) => eq(row.session, session))
							.orderBy((row) => row.at, "asc"),
				},
			),
			toolSpans: self.queries(
				toolSpans,
				{ map: (row) => row, reads: EVERY_SPAN },
				{
					ofSession: ({ session }: { session: SessionId }) =>
						query(ToolSpans)
							.where((row) => eq(row.session, session))
							.orderBy((row) => row.at, "asc"),
				},
			),
			// A writable is its object's own: others get a view of it.
			revision: self.derive([revision], ([now]) => now),
			compactionDefault: self.derive([compactionDefault], ([now]) => now),
			setCompactionDefault: async ({ value }, ctx) => {
				await self.tx(async (tx) => {
					if (value === null) {
						tx.delete(compactionTable, { id: COMPACTION_KEY });
					} else {
						tx.put(compactionTable, {
							id: COMPACTION_KEY,
							enabled: value.enabled,
							reserveTokens: value.reserveTokens,
							keepRecentTokens: value.keepRecentTokens,
						});
					}
				}, ctx);
				compactionDefault.set(value);
				return value;
			},
			record: async (row, ctx) => {
				await self.tx(async (tx) => {
					// Reported again after a lost answer: the row, with any tool time since, stays.
					if ((await tx.get(responses, { id: row.id })) === undefined) tx.put(responses, row);
				}, ctx);
				moved();
				return null;
			},
			tools: async ({ session, round: { id, conversation, toolMs, toolCalls, spans } }, ctx) => {
				await self.tx(async (tx) => {
					const row = await tx.get(responses, { id });
					if (row?.session === session) {
						tx.update(responses, { id }, { toolMs, toolCalls });
						if (spans !== undefined && spans.length > 0) {
							const conv = conversation ?? row.conversation;
							for (const [idx, span] of spans.entries()) {
								const spanId = `${id}:t${idx}`;
								if ((await tx.get(toolSpans, { id: spanId })) === undefined) {
									tx.put(toolSpans, {
										id: spanId,
										session,
										responseId: id,
										conversation: conv,
										at: span.at,
										toolName: span.toolName.slice(0, 64),
										durationMs: Math.max(0, Math.round(span.durationMs)),
										isError: span.isError,
									});
								}
							}
						}
					}
				}, ctx);
				moved();
				return null;
			},
			report: (request, ctx) =>
				self.tx(async (tx) => {
					const report = reportOf(request);
					const range = query(Responses)
						.where((row) => gte(row.at, request.since))
						.orderBy((row) => row.at, "asc");
					for await (const row of tx.rows(responses, range)) report.add(row);
					return report.done();
				}, ctx),
		};
	});
	host.serve(LiveBoard, (_params, self) => {
		const live = self.writable<LiveResponse | null>(null);
		return {
			live: self.derive([live], ([now]) => now),
			put: async (next) => {
				live.set(next.live);
				return null;
			},
		};
	});
}
