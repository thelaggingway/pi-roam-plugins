// A conversation's responses as turns: the responses that answered one message, together.

import type { ResponseRow, Totals } from "./contract.ts";
import { NO_TOTALS, plus } from "./figures.ts";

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
