// Pure compaction budget, radial fill math, and threshold presets for `stats`.
// Kept pure `.ts` so `node --test` can verify every calculation directly without TSX/DOM.

import type { CompactionSettings } from "@earendil-works/pi-roam/v1/sessions";

/** Pi Durable's standard fallback reserve when no custom reserveTokens is configured. */
export const DEFAULT_RESERVE_TOKENS = 16_384;

/** Minimum sensible reserve tokens when the user picks a custom "Compact at" ceiling. */
const MIN_RESERVE_TOKENS = 4_096;

export type CompactionLevel = "neutral" | "warning" | "negative";

export type CompactionBudget = {
	/** Whether automatic compaction is enabled (defaults to true in Pi Durable). */
	readonly enabled: boolean;
	/** Effective reserve tokens held back from `contextWindow` before auto-compaction triggers. */
	readonly reserveTokens: number;
	/** Effective token ceiling where compaction fires (`contextWindow - reserveTokens` when enabled). */
	readonly compactAt: number;
	/** Underlying model context window size (0 when unknown). */
	readonly contextWindow: number;
	/** Current context usage in tokens. */
	readonly used: number;
	/** Fill fraction `[0, 1]` against `compactAt` (or `contextWindow` if compaction is disabled). */
	readonly usedShare: number;
	/** Visual severity level for the radial ring & progress meter. */
	readonly level: CompactionLevel;
	/** True when this conversation has an explicit compaction override set. */
	readonly isCustom: boolean;
};

export type CompactionPreset = {
	readonly label: string;
	/** Target "Compact at" token count, or `"default"` to clear override, or `"off"` to disable auto-compact. */
	readonly target: number | "default" | "off";
};

/** Computes the effective compaction threshold and radial fill share for a conversation. */
export function effectiveCompactionBudget(
	used: number,
	contextWindow: number,
	compaction: CompactionSettings | null | undefined,
): CompactionBudget {
	const safeUsed = Math.max(0, used);
	const safeWindow = Math.max(0, contextWindow);
	const enabled = compaction?.enabled !== false;
	const isCustom =
		compaction !== null &&
		compaction !== undefined &&
		(compaction.enabled !== undefined ||
			compaction.reserveTokens !== undefined ||
			compaction.keepRecentTokens !== undefined ||
			compaction.backgroundTokens !== undefined);

	const defaultReserve = safeWindow > 0 ? Math.min(DEFAULT_RESERVE_TOKENS, Math.floor(safeWindow * 0.2)) : 0;
	const rawReserve =
		typeof compaction?.reserveTokens === "number" && Number.isFinite(compaction.reserveTokens)
			? Math.max(0, Math.round(compaction.reserveTokens))
			: defaultReserve;
	const reserveTokens = safeWindow > 0 ? Math.min(rawReserve, Math.max(0, safeWindow - 1)) : rawReserve;
	const compactAt = safeWindow === 0 ? 0 : enabled ? Math.max(1, safeWindow - reserveTokens) : safeWindow;
	const usedShare = compactAt > 0 ? Math.min(1, safeUsed / compactAt) : 0;
	const level: CompactionLevel = usedShare < 0.75 ? "neutral" : usedShare < 0.92 ? "warning" : "negative";

	return {
		enabled,
		reserveTokens,
		compactAt,
		contextWindow: safeWindow,
		used: safeUsed,
		usedShare,
		level,
		isCustom,
	};
}

/** Converts a user-chosen "Compact at" token count into Pi's `reserveTokens` field (`contextWindow - compactAt`). */
export function reserveFromCompactAt(contextWindow: number, compactAtTokens: number): number {
	if (!Number.isFinite(contextWindow) || contextWindow <= 0) return DEFAULT_RESERVE_TOKENS;
	const clampedTarget = Math.min(
		Math.max(MIN_RESERVE_TOKENS, Math.round(compactAtTokens)),
		Math.max(MIN_RESERVE_TOKENS, contextWindow - MIN_RESERVE_TOKENS),
	);
	return Math.max(MIN_RESERVE_TOKENS, contextWindow - clampedTarget);
}

/** Parses user input like `"256k"`, `"400K"`, `"0.5m"`, or `"250000"` into a token count (`undefined` if invalid). */
export function parseCompactAtInput(raw: string): number | undefined {
	const trimmed = raw.trim().toLowerCase().replace(/,/g, "");
	const match = /^(\d+(?:\.\d+)?)\s*([km])?$/.exec(trimmed);
	if (match === null) return undefined;
	const num = Number(match[1]);
	if (!Number.isFinite(num) || num <= 0) return undefined;
	const suffix = match[2];
	const mult = suffix === "m" ? 1_000_000 : suffix === "k" ? 1_000 : 1;
	const value = Math.round(num * mult);
	return value >= MIN_RESERVE_TOKENS ? value : undefined;
}

/** Generates sensible, window-aware quick compaction thresholds (always ending with Default & Off). */
export function compactionPresetsFor(contextWindow: number): readonly CompactionPreset[] {
	if (contextWindow <= 0) {
		return [
			{ label: "Default", target: "default" },
			{ label: "Off", target: "off" },
		];
	}
	const candidates =
		contextWindow >= 800_000
			? [128_000, 256_000, 400_000, 600_000]
			: contextWindow >= 300_000
				? [100_000, 200_000, 300_000]
				: contextWindow >= 150_000
					? [64_000, 120_000, 160_000]
					: [Math.round(contextWindow * 0.4), Math.round(contextWindow * 0.7)];
	const valid = candidates
		.filter((n) => n >= MIN_RESERVE_TOKENS && n <= contextWindow - MIN_RESERVE_TOKENS)
		.map(
			(target): CompactionPreset => ({
				label: target >= 1_000_000 ? `${+(target / 1_000_000).toFixed(1)}M` : `${Math.round(target / 1_000)}K`,
				target,
			}),
		);
	return [...valid, { label: "Default", target: "default" }, { label: "Off", target: "off" }];
}
