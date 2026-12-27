import { type ModelChoice, THINKING_LEVELS } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { EffortRows } from "./effort-contract.web.ts";

type Level = ModelChoice["thinking"];
export type Efforts = ReadonlyMap<string, readonly Level[]>;
const key = (providerName: string, model: string) => JSON.stringify([providerName, model]);

// A report is a replacement snapshot, never a patch. Conflicting sources can only narrow support.
export function indexEfforts(reports: Iterable<EffortRows>): Efforts {
	const index = new Map<string, readonly Level[]>();
	for (const rows of reports) {
		if (!Array.isArray(rows)) continue;
		for (const row of rows) {
			if (
				typeof row?.providerName !== "string" ||
				!row.providerName ||
				typeof row.model !== "string" ||
				!row.model ||
				!Array.isArray(row.levels)
			)
				continue;
			const id = key(row.providerName, row.model);
			const levels = THINKING_LEVELS.filter((level) => row.levels.includes(level));
			if (levels.length)
				index.set(
					id,
					(index.get(id) ?? THINKING_LEVELS).filter((level) => levels.includes(level)),
				);
		}
	}
	return index;
}

export function levelsFor(
	index: Efforts,
	rows: readonly ProviderRows[],
	provider: string,
	model: string,
): readonly Level[] {
	const row = rows.find((r) => r.provider === provider);
	const info = row?.models.find((m) => m.model === model);
	if (!row || !info) return [];
	if (!info.reasoning) return ["off"];
	return index.get(key(row.provider, model)) ?? index.get(key(row.name, model)) ?? THINKING_LEVELS;
}

/** Only implicit model switches may choose a default. Never reinterpret an explicit effort or a saved alias. */
export function pickEffort(levels: readonly Level[], preferred: Level, explicit: boolean): Level | undefined {
	if (levels.includes(preferred)) return preferred;
	if (explicit) return undefined;
	return levels.includes("medium") ? "medium" : levels[0];
}

export function supported(index: Efforts, rows: readonly ProviderRows[], choice: ModelChoice) {
	return levelsFor(index, rows, choice.provider, choice.model).includes(choice.thinking);
}

/** New ACP picks prefer an explicit selection, then a matching variant, never array order for Neon. */
export function acpEffort(model: string, levels: readonly string[], selected?: string) {
	const variant = model.match(/-(medium|high|xhigh|max)$/i)?.[1]?.toLowerCase();
	return [selected, variant, "medium", "high", "xhigh", "max"].find((l) => l && levels.includes(l)) ?? levels[0] ?? "";
}
