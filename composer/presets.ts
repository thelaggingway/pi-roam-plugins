// The person's presets: models with a thinking level, each under an @alias, as a preference of theirs.

import { arr, int, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { type ModelChoice, ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { CompactionSettings } from "@earendil-works/pi-roam/v1/sessions";
import { composerPlugin } from "./plugin.ts";

export const ALIAS_MAX = 24;
export const PRESETS_MAX = 24;

/**
 * One preset. It names its model by id, and its provider only when pinned from one: a default fits whichever provider
 * offers the model (`provider` ""). Optional `compactAt` sets a per-preset auto-compact threshold (`0` = off).
 */
export const Preset = obj({
	alias: str({ min: 1, max: ALIAS_MAX, pattern: "^[a-z0-9][a-z0-9.-]*$" }),
	provider: str({ max: 200 }),
	model: str({ min: 1, max: 200 }),
	thinking: ThinkingLevel,
	// ACP uses provider-defined values rather than Pi's closed ThinkingLevel enum.
	acpLevel: opt(str({ max: 100 })),
	compactAt: opt(int({ min: 0, max: 10_000_000 })),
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

/** ACP provider ids are never offered to a native Pi conversation. */
export function acpKey(id: string) {
	return `acp:${id}`;
}
export function isAcp(preset: Preset) {
	return preset.provider.startsWith("acp:");
}
export function acpPreset(alias: string, id: string, model: string, level: string): Preset {
	return { alias, provider: acpKey(id), model, thinking: "off", acpLevel: level };
}

/** The choice `preset` makes among `rows`; `undefined` while no provider here offers its model. */
export function choiceOf(preset: Preset, rows: readonly ProviderRows[]): ModelChoice | undefined {
	if (isAcp(preset)) return undefined;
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

/** Parses preset compaction text (`""` -> default/undefined, `"off"` -> 0, `"256k"`/`"400000"` -> tokens). */
export function parsePresetCompactAt(raw: string): number | undefined | "invalid" {
	const trimmed = raw.trim().toLowerCase().replace(/,/g, "");
	if (trimmed === "" || trimmed === "default") return undefined;
	if (trimmed === "off" || trimmed === "0") return 0;
	const match = /^(\d+(?:\.\d+)?)\s*([km])?$/.exec(trimmed);
	if (match === null) return "invalid";
	const n = Number(match[1]);
	if (!Number.isFinite(n) || n <= 0) return "invalid";
	const mult = match[2] === "m" ? 1_000_000 : match[2] === "k" ? 1_000 : 1;
	const value = Math.round(n * mult);
	return value >= 4_096 && value <= 10_000_000 ? value : "invalid";
}

/** Formats a preset's optional `compactAt` limit cleanly for badges and inputs. */
export function formatPresetCompactAt(compactAt: number | undefined): string {
	if (compactAt === undefined) return "";
	if (compactAt === 0) return "off";
	if (compactAt >= 1_000_000) return `${+(compactAt / 1_000_000).toFixed(2)}m`;
	if (compactAt >= 1_000) return `${Math.round(compactAt / 1_000)}k`;
	return String(compactAt);
}

/** Builds Pi Roam `CompactionSettings` for `preset` against its matched model's `contextWindow` (`undefined` = don't touch). */
export function compactionForPreset(preset: Preset, rows: readonly ProviderRows[]): CompactionSettings | undefined {
	if (preset.compactAt === undefined) return undefined;
	if (preset.compactAt === 0) return { enabled: false };
	let contextWindow = 0;
	for (const row of rows) {
		if (preset.provider !== "" && preset.provider !== row.provider) continue;
		const hit = row.models.find((info) => info.model === preset.model);
		if (hit !== undefined && hit.contextWindow > 0) {
			contextWindow = hit.contextWindow;
			break;
		}
	}
	if (contextWindow <= 0) return undefined;
	const clampedTarget = Math.min(Math.max(4_096, preset.compactAt), Math.max(4_096, contextWindow - 4_096));
	return { enabled: true, reserveTokens: Math.max(4_096, contextWindow - clampedTarget) };
}
