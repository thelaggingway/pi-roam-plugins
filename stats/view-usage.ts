// Pure transcript fallback & contextWindow resolver for `stats`.
// Ensures pre-existing threads (created before `stats` was enabled or before plugin rename) and brand-new
// sessions still display real live context usage, token breakdown, and full per-thread `Compact at` controls.

import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";

export type ViewUsageSummary = {
	readonly used: number;
	readonly input: number;
	readonly output: number;
	readonly reasoning: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
	readonly cost: number;
	readonly replyCount: number;
	readonly lastModel: string;
	readonly lastProvider: string;
};

function num(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Extracts real token usage and latest context occupancy directly from Pi Durable's `ConversationView.entries`.
 * Works for any session regardless of when `stats` was installed.
 */
export function usageFromViewEntries(entries: readonly unknown[] | undefined): ViewUsageSummary {
	let used = 0;
	let input = 0;
	let output = 0;
	let reasoning = 0;
	let cacheRead = 0;
	let cacheWrite = 0;
	let cost = 0;
	let replyCount = 0;
	let lastModel = "";
	let lastProvider = "";

	if (!Array.isArray(entries)) {
		return { used, input, output, reasoning, cacheRead, cacheWrite, cost, replyCount, lastModel, lastProvider };
	}

	for (const entry of entries) {
		if (typeof entry !== "object" || entry === null) continue;
		const modelMessages = (entry as { model?: unknown }).model;
		if (!Array.isArray(modelMessages)) continue;
		for (const msg of modelMessages) {
			if (typeof msg !== "object" || msg === null) continue;
			const rec = msg as {
				role?: unknown;
				model?: unknown;
				provider?: unknown;
				usage?: {
					input?: unknown;
					output?: unknown;
					reasoning?: unknown;
					cacheRead?: unknown;
					cacheWrite?: unknown;
					totalTokens?: unknown;
					cost?: { total?: unknown };
				};
			};
			if (rec.role !== "assistant" || typeof rec.usage !== "object" || rec.usage === null) continue;
			const u = rec.usage;
			const msgIn = num(u.input);
			const msgOut = num(u.output);
			const msgReason = num(u.reasoning);
			const msgRead = num(u.cacheRead);
			const msgWrite = num(u.cacheWrite);
			const msgTotal = num(u.totalTokens) || msgIn + msgOut + msgRead + msgWrite;
			const msgCost = num(u.cost?.total);
			if (msgTotal === 0 && msgOut === 0 && msgCost === 0) continue;

			input += msgIn;
			output += msgOut;
			reasoning += msgReason;
			cacheRead += msgRead;
			cacheWrite += msgWrite;
			cost += msgCost;
			used = msgTotal;
			replyCount += 1;
			if (typeof rec.model === "string" && rec.model !== "") lastModel = rec.model;
			if (typeof rec.provider === "string" && rec.provider !== "") lastProvider = rec.provider;
		}
	}

	return { used, input, output, reasoning, cacheRead, cacheWrite, cost, replyCount, lastModel, lastProvider };
}

/**
 * Resolves the active model's context window from (1) recorded `stats`, (2) session's active `ModelChoice` in
 * `useSessionModels`, or (3) the latest assistant message's model id in `useSessionModels`.
 */
export function resolveContextWindow(
	statsWindow: number | undefined,
	modelsRows: readonly ProviderRows[] | undefined,
	activeModel: ModelChoice | null | undefined,
	fallbackModelName?: string,
): number {
	if (typeof statsWindow === "number" && statsWindow > 0) return statsWindow;
	if (modelsRows === undefined) return 0;

	if (activeModel !== null && activeModel !== undefined) {
		for (const row of modelsRows) {
			if (row.provider !== activeModel.provider) continue;
			const hit = row.models.find((m) => m.model === activeModel.model);
			if (hit !== undefined && hit.contextWindow > 0) return hit.contextWindow;
		}
		for (const row of modelsRows) {
			const hit = row.models.find((m) => m.model === activeModel.model);
			if (hit !== undefined && hit.contextWindow > 0) return hit.contextWindow;
		}
	}

	if (fallbackModelName) {
		for (const row of modelsRows) {
			const hit = row.models.find((m) => m.model === fallbackModelName);
			if (hit !== undefined && hit.contextWindow > 0) return hit.contextWindow;
		}
	}

	return 0;
}

/** Undefined means Stats is still loading. Only a confirmed empty conversation needs transcript entries. */
export function contextSources(rows: readonly { readonly contextWindow: number }[] | undefined) {
	return { view: rows?.length === 0, models: rows !== undefined && (rows.at(-1)?.contextWindow ?? 0) <= 0 };
}
