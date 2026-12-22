// Pure arithmetic over recorded responses, shared by the server's report and the page.

import {
	type Bucket,
	type ModelTotals,
	RECENT_SESSIONS,
	type Report,
	type ReportRequest,
	type ResponseRow,
	type SessionTotals,
	type Totals,
	UNKNOWN,
} from "./contract.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const NO_TOTALS: Totals = {
	responses: 0,
	input: 0,
	output: 0,
	reasoning: 0,
	cacheRead: 0,
	cacheWrite: 0,
	cost: 0,
	speedTokens: 0,
	speedMs: 0,
	ttftMs: 0,
	ttftCount: 0,
	toolMs: 0,
};

/** `totals` with `row` added. */
export function plus(totals: Totals, row: ResponseRow): Totals {
	const timed = row.durationMs > 0 && row.output > 0;
	const first = row.ttftMs !== UNKNOWN;
	return {
		responses: totals.responses + 1,
		input: totals.input + row.input,
		output: totals.output + row.output,
		reasoning: totals.reasoning + row.reasoning,
		cacheRead: totals.cacheRead + row.cacheRead,
		cacheWrite: totals.cacheWrite + row.cacheWrite,
		cost: totals.cost + row.costTotal,
		speedTokens: totals.speedTokens + (timed ? row.output : 0),
		speedMs: totals.speedMs + (timed ? row.durationMs : 0),
		ttftMs: totals.ttftMs + (first ? row.ttftMs : 0),
		ttftCount: totals.ttftCount + (first ? 1 : 0),
		toolMs: totals.toolMs + row.toolMs,
	};
}

/** Output tokens a second over the whole response time; `undefined` while nothing was timed. */
export function tokensPerSecond(totals: Pick<Totals, "speedTokens" | "speedMs">): number | undefined {
	return totals.speedMs === 0 ? undefined : totals.speedTokens / (totals.speedMs / 1000);
}

/** The mean time to first token; `undefined` while none was seen. */
export function meanTtft(totals: Pick<Totals, "ttftMs" | "ttftCount">): number | undefined {
	return totals.ttftCount === 0 ? undefined : totals.ttftMs / totals.ttftCount;
}

/** The share of the prompt read from the cache; `undefined` for no prompt. */
export function cacheHitRate(usage: Pick<Totals, "input" | "cacheRead" | "cacheWrite">): number | undefined {
	const prompt = usage.input + usage.cacheRead + usage.cacheWrite;
	return prompt === 0 ? undefined : usage.cacheRead / prompt;
}

/** The start of the reader's hour or day holding `at`. */
export function bucketStart(at: number, { bucket, offsetMinutes }: Omit<ReportRequest, "since">): number {
	const size = bucket === "hour" ? HOUR : DAY;
	const shift = offsetMinutes * 60_000;
	return Math.floor((at - shift) / size) * size + shift;
}

/** Collects a report one row at a time, so the server never holds the table. */
export function reportOf(request: ReportRequest) {
	let totals = NO_TOTALS;
	const buckets = new Map<number, Bucket>();
	const models = new Map<string, ModelTotals>();
	const sessions = new Map<string, SessionTotals>();
	return {
		add(row: ResponseRow): void {
			totals = plus(totals, row);
			const start = bucketStart(row.at, request);
			// Cast: a whole number of milliseconds, computed from an `EpochMs`.
			buckets.set(start, { start: start as Bucket["start"], ...plus(buckets.get(start) ?? NO_TOTALS, row) });
			const { provider, providerName, model, session } = row;
			const key = JSON.stringify([provider, model]);
			models.set(key, { provider, providerName, model, ...plus(models.get(key) ?? NO_TOTALS, row) });
			const seen = sessions.get(session);
			const newest = seen === undefined || row.at >= seen.lastAt;
			sessions.set(session, {
				...plus(seen ?? NO_TOTALS, row),
				session,
				lastAt: newest ? row.at : seen.lastAt,
				model: newest ? model : seen.model,
			});
		},
		done(): Report {
			return {
				totals,
				buckets: [...buckets.values()].sort((a, b) => a.start - b.start),
				models: [...models.values()].sort((a, b) => b.cost - a.cost || b.responses - a.responses),
				sessions: [...sessions.values()].sort((a, b) => b.lastAt - a.lastAt).slice(0, RECENT_SESSIONS),
				sessionCount: sessions.size,
			};
		},
	};
}

/** The time covered by `spans`, overlaps counted once. */
export function covered(spans: readonly { readonly start: number; readonly end: number }[]): number {
	let total = 0;
	let until = Number.NEGATIVE_INFINITY;
	for (const { start, end } of [...spans].sort((a, b) => a.start - b.start)) {
		if (end <= until) continue;
		total += end - Math.max(start, until);
		until = end;
	}
	return total;
}

/** The first of 1, 2, 2.5, 5, 10 times a power of ten at or above `value`. */
export function niceTop(value: number): number {
	if (value <= 0) return 0;
	const power = 10 ** Math.floor(Math.log10(value));
	return ([1, 2, 2.5, 5, 10].find((step) => step * power >= value) ?? 10) * power;
}
