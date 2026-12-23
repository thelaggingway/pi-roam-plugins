// A conversation's responses as turns: the responses that answered one message, together.

import type { ResponseRow, Totals } from "./contract.ts";
import { NO_TOTALS, plus } from "./figures.ts";
import { speed } from "./format.ts";

export type Turn = {
	readonly turn: string;
	readonly at: number;
	readonly model: string;
	/** The context after its last response. */
	readonly contextTokens: number;
	/** The time its responses took, one after the other. */
	readonly responseMs: number;
	readonly toolCalls: number;
	readonly totals: Totals;
};

/** `rows`, oldest first, as turns in the order they began. */
export function turnsOf(rows: readonly ResponseRow[]): readonly Turn[] {
	const turns = new Map<string, Turn>();
	for (const row of rows) {
		const known = turns.get(row.turn);
		turns.set(row.turn, {
			turn: row.turn,
			at: known?.at ?? row.at,
			model: row.model,
			contextTokens: row.contextTokens,
			responseMs: (known?.responseMs ?? 0) + row.durationMs,
			toolCalls: (known?.toolCalls ?? 0) + row.toolCalls,
			totals: plus(known?.totals ?? NO_TOTALS, row),
		});
	}
	return [...turns.values()];
}

export function totalsOf(rows: readonly ResponseRow[]): Totals {
	return rows.reduce(plus, NO_TOTALS);
}

// Pi's answer time and the recorder both use the assistant message timestamp. A turn can
// contain tool rounds before that final message. Never guess from the closest timestamp.
export function answerTimings(rows: readonly ResponseRow[], conversation?: string) {
	const turns = new Map<string, { first: number; tokens: number; ms: number }>();
	const at = new Map<number, string | null>();
	for (const row of rows) {
		if (conversation !== undefined && row.conversation !== conversation) continue;
		const key = `${row.conversation}:${row.turn}`;
		const turn = turns.get(key) ?? { first: row.ttftMs, tokens: 0, ms: 0 };
		if (row.durationMs > 0 && row.output > 0) {
			turn.tokens += row.output;
			turn.ms += row.durationMs;
		}
		turns.set(key, turn);
		if (row.at > 0) at.set(row.at, at.has(row.at) ? null : key);
	}
	const labels = new Map<number, string>();
	for (const [timestamp, key] of at) {
		if (key === null) continue;
		const { first, tokens, ms } = turns.get(key)!;
		const parts = [];
		if (first >= 0) parts.push(`${first < 100 ? `${first}ms` : `${(first / 1000).toFixed(1)}s`} TTFT`);
		if (ms > 0) parts.push(speed((tokens * 1000) / ms));
		if (parts.length) labels.set(timestamp, parts.join(" · "));
	}
	return labels;
}
