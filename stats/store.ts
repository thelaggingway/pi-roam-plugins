// The stats on the server: one row per response, and each session's request under way (in memory: a restart ends it).

import {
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
	union,
} from "@earendil-works/pi-roam/v1";
import { LiveResponse, RESPONSE_FIELDS, Report, ReportRequest, ResponseRow, ToolRound } from "./contract.ts";
import { reportOf } from "./figures.ts";
import { statsPlugin } from "./plugin.ts";

export const StatsStore = statsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		responses: queries(ResponseRow, { ofSession: obj({ session: SessionId }) }),
		/** Moves with each recorded response or tool round. */
		revision: int(),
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

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(StatsStore, (_params, self) => {
		const responses = self.table(Responses);
		const revision = self.writable(0);
		const moved = () => revision.set(revision.value + 1);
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
			// A writable is its object's own: others get a view of it.
			revision: self.derive([revision], ([now]) => now),
			record: async (row, ctx) => {
				await self.tx(async (tx) => {
					// Reported again after a lost answer: the row, with any tool time since, stays.
					if ((await tx.get(responses, { id: row.id })) === undefined) tx.put(responses, row);
				}, ctx);
				moved();
				return null;
			},
			tools: async ({ session, round: { id, toolMs, toolCalls } }, ctx) => {
				await self.tx(async (tx) => {
					const row = await tx.get(responses, { id });
					if (row?.session === session) tx.update(responses, { id }, { toolMs, toolCalls });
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
