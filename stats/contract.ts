// The stats contract: one row per provider response, a session's live and recorded figures for whoever may read the
// session, and the owner's cross-session report. The worker writes through `StatsRecorder`, admitted for its own session.

import {
	arr,
	bool,
	EpochMs,
	int,
	listOf,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { statsPlugin } from "./plugin.ts";

/** Said for a time or count nobody measured (columns are never optional). */
export const UNKNOWN = -1;

/** A response's columns (plain: a table column carries no bound). `output` includes `reasoning`; `contextWindow` 0 and times `UNKNOWN` mean not known. */
export const RESPONSE_FIELDS = {
	/** `<session>:<conversation>:<task>:<request time>`: a response is written once, however often it is reported. */
	id: str(),
	session: SessionId,
	/** The conversation that made the request: a fork inherits history, never the rows of it. */
	conversation: str(),
	/** Groups the responses that answered one message (a turn). */
	turn: str(),
	at: EpochMs,
	provider: str(),
	providerName: str(),
	model: str(),
	thinking: str(),
	input: int(),
	output: int(),
	reasoning: int(),
	cacheRead: int(),
	cacheWrite: int(),
	costInput: num(),
	costOutput: num(),
	costCacheRead: num(),
	costCacheWrite: num(),
	costTotal: num(),
	/** Whether `costTotal` is the provider's billed cost (else the catalog's estimate). */
	costBilled: bool(),
	durationMs: int(),
	/** Request start to the first streamed text, thinking or call, as the worker saw it (approximate). */
	ttftMs: int(),
	contextTokens: int(),
	contextWindow: int(),
	stopReason: str(),
	/** Wall time of the tool round this response asked for (overlapping calls counted once). */
	toolMs: int(),
	toolCalls: int(),
};

export const ResponseRow = obj(RESPONSE_FIELDS);
export type ResponseRow = Static<typeof ResponseRow>;

/** One bounded tool execution span (name + duration + error flag only; never stores args, output, or secrets). */
export const TOOL_SPAN_FIELDS = {
	id: str(),
	session: SessionId,
	responseId: str(),
	conversation: str(),
	at: EpochMs,
	toolName: str(),
	durationMs: int(),
	isError: bool(),
};
export const ToolSpanRow = obj(TOOL_SPAN_FIELDS);
export type ToolSpanRow = Static<typeof ToolSpanRow>;

export const ToolSpanInput = obj({
	toolName: str({ min: 1, max: 64 }),
	durationMs: int({ min: 0 }),
	isError: bool(),
	at: EpochMs,
});
export type ToolSpanInput = Static<typeof ToolSpanInput>;

/** A tool round's time, told once its tools ended (plus up to 8 slowest tool spans in that round). */
export const ToolRound = obj({
	id: str({ max: 400 }),
	conversation: opt(str({ max: 200 })),
	toolMs: int({ min: 0 }),
	toolCalls: int({ min: 0 }),
	spans: opt(arr(ToolSpanInput, { max: 8 })),
});
export type ToolRound = Static<typeof ToolRound>;

/** The request under way: when it began, its first token, and an estimate of the tokens streamed so far. */
export const LiveResponse = obj({
	conversation: str({ max: 200 }),
	model: str({ max: 200 }),
	startedAt: EpochMs,
	ttftMs: int(),
	elapsedMs: int({ min: 0 }),
	approxTokens: int({ min: 0 }),
});
export type LiveResponse = Static<typeof LiveResponse>;

/** What a session's worker reports, for its own session only. */
export const StatsRecorder = statsPlugin.remote("recorder", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		record: method(ResponseRow),
		tools: method(ToolRound),
		live: method(obj({ live: union([LiveResponse, nul()]) })),
	},
});

/** A session's figures, for whoever may read the session. */
export const SessionStats = statsPlugin.remote("session", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		responses: listOf(ResponseRow),
		toolSpans: listOf(ToolSpanRow),
		live: union([LiveResponse, nul()]),
	},
});

/** Summed figures of a group of responses. `speedTokens`/`speedMs` and `ttftMs`/`ttftCount` cover measured ones only. */
const TOTALS = {
	responses: int(),
	input: int(),
	output: int(),
	reasoning: int(),
	cacheRead: int(),
	cacheWrite: int(),
	cost: num(),
	speedTokens: int(),
	speedMs: int(),
	ttftMs: int(),
	ttftCount: int(),
	toolMs: int(),
};
export const Totals = obj(TOTALS);
export type Totals = Static<typeof Totals>;

export const Bucket = obj({ start: EpochMs, ...TOTALS });
export type Bucket = Static<typeof Bucket>;
export const ModelTotals = obj({ provider: str(), providerName: str(), model: str(), ...TOTALS });
export type ModelTotals = Static<typeof ModelTotals>;
export const SessionTotals = obj({ session: SessionId, lastAt: EpochMs, model: str(), ...TOTALS });
export type SessionTotals = Static<typeof SessionTotals>;

export const Report = obj({
	totals: Totals,
	/** Only buckets with a response, oldest first. */
	buckets: arr(Bucket),
	/** The costliest first. */
	models: arr(ModelTotals),
	/** The most recent first, at most `RECENT_SESSIONS`; `sessionCount` counts them all. */
	sessions: arr(SessionTotals),
	sessionCount: int(),
});
export type Report = Static<typeof Report>;

export const ReportRequest = obj({
	since: EpochMs,
	bucket: oneOf("hour", "day"),
	/** `Date#getTimezoneOffset()` of the reader, so a day is theirs. */
	offsetMinutes: int({ min: -1000, max: 1000 }),
});
export type ReportRequest = Static<typeof ReportRequest>;

export const RECENT_SESSIONS = 25;

/** The owner's report across every session. `revision` moves with each recorded response. */
export const StatsHistory = statsPlugin.remote("history", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { revision: int() },
	methods: { report: method(ReportRequest, Report) },
});

/** On-demand Pi host system resource snapshot (CPU %, memory, root disk) for the owner only. */
export const HostSnapshot = obj({
	cpuPercent: num({ min: 0, max: 100 }),
	cpuCores: int({ min: 1 }),
	load1: num({ min: 0 }),
	memUsedBytes: int({ min: 0 }),
	memTotalBytes: int({ min: 0 }),
	diskUsedBytes: int({ min: 0 }),
	diskTotalBytes: int({ min: 0 }),
});
export type HostSnapshot = Static<typeof HostSnapshot>;

/** Owner-only on-demand sampler for Pi host CPU / Memory / Disk. Zero background polling when closed. */
export const HostResources = statsPlugin.remote("host", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { sample: method(obj({}), HostSnapshot) },
});

/** Global default compaction policy stored on the Pi (applied via `HarnessSettings` when no per-thread override exists). */
export const GlobalCompaction = obj({
	enabled: bool(),
	/** Reserve tokens held back from contextWindow (`0` = Pi Durable default). */
	reserveTokens: int({ min: 0, max: 10_000_000 }),
	/** Recent tokens kept uncompacted (`0` = Pi Durable default). */
	keepRecentTokens: int({ min: 0, max: 10_000_000 }),
});
export type GlobalCompaction = Static<typeof GlobalCompaction>;

/** Pi-wide default compaction policy: readable by workers & signed-in readers, writable by owners only. */
export const CompactionDefaults = statsPlugin.remote("compaction-defaults", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ owner: bool() }),
	state: {
		value: union([GlobalCompaction, nul()]),
		canConfigure: bool(),
	},
	methods: { set: method(obj({ value: union([GlobalCompaction, nul()]) }), union([GlobalCompaction, nul()])) },
});

/** The full-page history. */
export const StatsApp = statsPlugin.app("history");
