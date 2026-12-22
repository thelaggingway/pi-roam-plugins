// The person's presets: models with a thinking level, each under an @alias, as a preference of theirs.

import { arr, obj, type Static, str } from "@earendil-works/pi-roam/v1";
import { type ModelChoice, ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { composerPlugin } from "./plugin.ts";

export const ALIAS_MAX = 24;
export const PRESETS_MAX = 24;

/**
 * One preset. It names its model by id, and its provider only when pinned from one: a default fits whichever provider
 * offers the model (`provider` "").
 */
export const Preset = obj({
	alias: str({ min: 1, max: ALIAS_MAX, pattern: "^[a-z0-9][a-z0-9.-]*$" }),
	provider: str({ max: 200 }),
	model: str({ min: 1, max: 200 }),
	thinking: ThinkingLevel,
});
export type Preset = Static<typeof Preset>;

export const Presets = composerPlugin.preference<Preset[]>("presets", {
	version: 1,
	schema: arr(Preset, { max: PRESETS_MAX }),
	default: [
		{ alias: "flash", provider: "", model: "Coralbricks/deepseek-v4.1-flash", thinking: "low" },
		{ alias: "qwen", provider: "", model: "Coralbricks/qwen4-35b-a3b", thinking: "low" },
		{ alias: "glm", provider: "", model: "Boundless/glm-5.3-flash", thinking: "low" },
		{ alias: "deep", provider: "", model: "Coralbricks/deepseek-v4.1-flash", thinking: "high" },
	],
});

/** The choice `preset` makes among `rows`; `undefined` while no provider here offers its model. */
export function choiceOf(preset: Preset, rows: readonly ProviderRows[]): ModelChoice | undefined {
	for (const row of rows) {
		if (preset.provider !== "" && preset.provider !== row.provider) continue;
		const model = row.models.find((info) => info.model === preset.model);
		if (model !== undefined) return { provider: row.provider, model: model.model, thinking: preset.thinking };
	}
	return undefined;
}

/** Whether `a` and `b` choose the same model at the same level. */
export function sameChoice(a: ModelChoice | undefined, b: ModelChoice | null): boolean {
	return (
		a !== undefined && b !== null && a.provider === b.provider && a.model === b.model && a.thinking === b.thinking
	);
}

/** `text` as an alias's characters allow, "" when nothing of it is left. */
export function aliasOf(text: string): string {
	return text
		.toLowerCase()
		.replace(/^@/, "")
		.replace(/[^a-z0-9.-]+/g, "-")
		.replace(/^[^a-z0-9]+/, "")
		.slice(0, ALIAS_MAX);
}

/** An alias for `model` no preset of `presets` has: its last part, numbered when taken. */
export function freeAlias(model: string, presets: readonly Preset[]): string {
	const base = aliasOf(model.split("/").at(-1) ?? "").slice(0, ALIAS_MAX - 3) || "model";
	const taken = new Set(presets.map((preset) => preset.alias));
	if (!taken.has(base)) return base;
	for (let at = 2; ; at++) if (!taken.has(`${base}-${at}`)) return `${base}-${at}`;
}
