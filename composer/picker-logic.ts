// Pure data & ranking logic for the horizontal-tabbed Model Picker (providers, favorites/@presets,
// inline reasoning levels, and Architecture-C ACP launch tabs). Tested directly without DOM.

import { type ModelChoice, THINKING_LEVELS } from "@earendil-works/pi-roam/v1/harness";
import type { ModelInfo, ProviderId, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { AcpBridgeProvider } from "../shared/acp-bridge.ts";
import { choiceOf, freeAlias, PRESETS_MAX, type Preset } from "./presets.ts";

export type ThinkingLevel = ModelChoice["thinking"];

export type PickerTab =
	| { readonly id: "favorites"; readonly kind: "favorites"; readonly label: string; readonly count: number }
	| {
			readonly id: string;
			readonly kind: "native";
			readonly provider: ProviderId;
			readonly label: string;
			readonly fullName: string;
			readonly count: number;
	  }
	| {
			readonly id: string;
			readonly kind: "acp";
			readonly acp: AcpBridgeProvider;
			readonly label: string;
			readonly count: number;
	  };

export type NativePickerItem = {
	readonly kind: "native";
	readonly key: string;
	readonly provider: ProviderId;
	readonly providerLabel: string;
	readonly model: ModelInfo;
	readonly subGroup: string | null;
	readonly preset: Preset | undefined;
};

export type AcpPickerItem = {
	readonly kind: "acp";
	readonly key: string;
	readonly acp: AcpBridgeProvider;
	readonly modelId: string;
	readonly modelName: string;
	readonly description: string | undefined;
	readonly thoughtLevels: readonly string[];
};

export type PickerItem = NativePickerItem | AcpPickerItem;

/** Compact reasoning levels shown inline on each reasoning-capable model row. */
export const QUICK_THINKING_LEVELS: readonly ThinkingLevel[] = ["off", "low", "medium", "high", "xhigh"];

export const ALL_THINKING_LEVELS: readonly ThinkingLevel[] = THINKING_LEVELS;

/** Produces a short, readable tab label (e.g. `bifrost-opencode-go` → `opencode-go`). */
export function shortProviderLabel(name: string): string {
	const trimmed = name.trim();
	if (/^bifrost[-_]/i.test(trimmed)) return trimmed.replace(/^bifrost[-_]/i, "");
	return trimmed || "Provider";
}

/** Extracts an optional upstream sub-group prefix when a gateway model uses `Vendor/model-id`. */
export function subGroupOf(modelId: string): string | null {
	const slash = modelId.indexOf("/");
	if (slash <= 0 || slash >= modelId.length - 1) return null;
	return modelId.slice(0, slash);
}

/** Finds a matching favorite preset for `(provider, model)`. */
export function findPreset(presets: readonly Preset[], provider: ProviderId, model: string): Preset | undefined {
	return presets.find((p) => p.model === model && (p.provider === "" || p.provider === provider));
}

/** Toggles a model in/out of the user's saved `Presets` list, returning the updated array. */
export function toggleFavoritePreset(
	presets: readonly Preset[],
	target: { readonly provider: ProviderId; readonly model: string; readonly thinking: ThinkingLevel },
): Preset[] {
	const existing = findPreset(presets, target.provider, target.model);
	if (existing !== undefined) {
		return presets.filter((p) => p !== existing);
	}
	if (presets.length >= PRESETS_MAX) return [...presets];
	return [
		...presets,
		{
			alias: freeAlias(target.model, presets),
			provider: target.provider,
			model: target.model,
			thinking: target.thinking,
		},
	];
}

/** Updates a favorited model's saved thinking level when changed inline from the picker. */
export function updateFavoriteThinking(
	presets: readonly Preset[],
	provider: ProviderId,
	model: string,
	thinking: ThinkingLevel,
): Preset[] | undefined {
	const existing = findPreset(presets, provider, model);
	if (existing === undefined || existing.thinking === thinking) return undefined;
	return presets.map((p) => (p === existing ? { ...p, thinking } : p));
}

/** Builds horizontal tabs: Favorites ★ first, then each native/Bifrost provider, then ACP providers (when bridged). */
export function buildProviderTabs(
	models: readonly ProviderRows[],
	presets: readonly Preset[],
	acpProviders: readonly AcpBridgeProvider[] = [],
): PickerTab[] {
	const offeredFavCount = presets.filter((preset) => choiceOf(preset, models) !== undefined).length;
	const tabs: PickerTab[] = [{ id: "favorites", kind: "favorites", label: "Favorites", count: offeredFavCount }];
	for (const row of models) {
		if (row.models.length === 0) continue;
		const fullName = row.name || row.providerName || "Provider";
		tabs.push({
			id: `native:${row.provider}`,
			kind: "native",
			provider: row.provider,
			label: shortProviderLabel(fullName),
			fullName,
			count: row.models.length,
		});
	}
	for (const acp of acpProviders) {
		tabs.push({
			id: `acp:${acp.providerId}`,
			kind: "acp",
			acp,
			label: acp.name,
			count: acp.models.length,
		});
	}
	return tabs;
}

/** Resolves the initial active tab: current model's provider tab, else first native provider, else Favorites. */
export function initialTabId(
	tabs: readonly PickerTab[],
	value: ModelChoice | null,
	activeAcpProviderId?: string,
): string {
	if (activeAcpProviderId !== undefined) {
		const acpTab = tabs.find((t) => t.id === `acp:${activeAcpProviderId}`);
		if (acpTab !== undefined) return acpTab.id;
	}
	if (value !== null) {
		const match = tabs.find((t) => t.kind === "native" && t.provider === value.provider);
		if (match !== undefined) return match.id;
	}
	const firstNative = tabs.find((t) => t.kind === "native");
	return firstNative?.id ?? tabs[0]?.id ?? "favorites";
}

function matchScore(haystack: string, name: string, words: readonly string[]): number {
	const lower = haystack.toLowerCase();
	if (!words.every((w) => lower.includes(w))) return -1;
	const lowerName = name.toLowerCase();
	const joined = words.join(" ");
	if (lowerName === joined) return 100;
	if (lowerName.startsWith(joined)) return 80;
	if (lowerName.includes(joined)) return 60;
	return 30;
}

/** Filters and ranks models for the active tab (or across ALL providers whenever `query` is non-empty). */
export function filterPickerItems({
	tabId,
	query,
	models,
	presets,
	acpProviders = [],
}: {
	readonly tabId: string;
	readonly query: string;
	readonly models: readonly ProviderRows[];
	readonly presets: readonly Preset[];
	readonly acpProviders?: readonly AcpBridgeProvider[];
}): PickerItem[] {
	const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

	if (words.length > 0) {
		const scored: { readonly score: number; readonly item: PickerItem }[] = [];
		for (const row of models) {
			const providerLabel = row.name || row.providerName || "Provider";
			for (const info of row.models) {
				const preset = findPreset(presets, row.provider, info.model);
				const hay = `${info.name} ${info.model} ${providerLabel} ${preset ? `@${preset.alias}` : ""}`;
				const score = matchScore(hay, info.name, words);
				if (score < 0) continue;
				scored.push({
					score: score + (preset !== undefined ? 10 : 0),
					item: {
						kind: "native",
						key: `${row.provider}:${info.model}`,
						provider: row.provider,
						providerLabel: shortProviderLabel(providerLabel),
						model: info,
						subGroup: null,
						preset,
					},
				});
			}
		}
		for (const acp of acpProviders) {
			if (acp.models.length === 0) {
				const hay = `${acp.name} ${acp.harness} acp default`;
				const score = matchScore(hay, acp.name, words);
				if (score >= 0) {
					scored.push({
						score,
						item: {
							kind: "acp",
							key: `acp:${acp.providerId}:default`,
							acp,
							modelId: "",
							modelName: `${acp.name} (default)`,
							description: acp.statusLabel,
							thoughtLevels: [],
						},
					});
				}
				continue;
			}
			for (const m of acp.models) {
				const hay = `${m.name} ${m.id} ${acp.name} ${acp.harness} acp`;
				const score = matchScore(hay, m.name, words);
				if (score < 0) continue;
				scored.push({
					score,
					item: {
						kind: "acp",
						key: `acp:${acp.providerId}:${m.id}`,
						acp,
						modelId: m.id,
						modelName: m.name,
						description: m.description,
						thoughtLevels: m.thoughtLevels ?? [],
					},
				});
			}
		}
		scored.sort((a, b) => b.score - a.score);
		return scored.map((entry) => entry.item);
	}

	if (tabId === "favorites") {
		const favs: NativePickerItem[] = [];
		for (const preset of presets) {
			const choice = choiceOf(preset, models);
			if (choice === undefined) continue;
			const row = models.find((r) => r.provider === choice.provider);
			const info = row?.models.find((m) => m.model === choice.model);
			if (row === undefined || info === undefined) continue;
			favs.push({
				kind: "native",
				key: `fav:${preset.alias}:${row.provider}:${info.model}`,
				provider: row.provider,
				providerLabel: shortProviderLabel(row.name || row.providerName || "Provider"),
				model: info,
				subGroup: null,
				preset,
			});
		}
		return favs;
	}

	if (tabId.startsWith("acp:")) {
		const providerId = tabId.slice(4);
		const acp = acpProviders.find((p) => p.providerId === providerId);
		if (acp === undefined) return [];
		if (acp.models.length === 0) {
			return [
				{
					kind: "acp",
					key: `acp:${acp.providerId}:default`,
					acp,
					modelId: "",
					modelName: `Start ${acp.name} session`,
					description: acp.ready
						? "Uses provider default model"
						: `${acp.statusLabel} — probe in Settings to list models`,
					thoughtLevels: [],
				},
			];
		}
		return acp.models.map(
			(m): AcpPickerItem => ({
				kind: "acp",
				key: `acp:${acp.providerId}:${m.id}`,
				acp,
				modelId: m.id,
				modelName: m.name,
				description: m.description,
				thoughtLevels: m.thoughtLevels ?? [],
			}),
		);
	}

	const nativeId = tabId.startsWith("native:") ? tabId.slice(7) : tabId;
	const row = models.find((r) => r.provider === nativeId);
	if (row === undefined) return [];
	const providerLabel = shortProviderLabel(row.name || row.providerName || "Provider");
	return row.models.map(
		(info): NativePickerItem => ({
			kind: "native",
			key: `${row.provider}:${info.model}`,
			provider: row.provider,
			providerLabel,
			model: info,
			subGroup: subGroupOf(info.model),
			preset: findPreset(presets, row.provider, info.model),
		}),
	);
}

/** Groups native tab items by vendor prefix (e.g. `Coralbricks/`, `Boundless/`) when at least one sub-group exists. */
export function groupPickerItems(
	items: readonly PickerItem[],
	query: string,
	tabId: string,
): { readonly label: string | null; readonly items: readonly PickerItem[] }[] {
	if (query.trim() !== "" || tabId === "favorites" || tabId.startsWith("acp:")) {
		return [{ label: null, items }];
	}
	const ungrouped: PickerItem[] = [];
	const groups = new Map<string, PickerItem[]>();
	for (const item of items) {
		const sub = item.kind === "native" ? item.subGroup : null;
		if (sub === null) {
			ungrouped.push(item);
		} else {
			const list = groups.get(sub);
			if (list !== undefined) list.push(item);
			else groups.set(sub, [item]);
		}
	}
	if (groups.size <= 1) return [{ label: null, items }];
	const sections: { readonly label: string | null; readonly items: readonly PickerItem[] }[] = [];
	if (ungrouped.length > 0) sections.push({ label: null, items: ungrouped });
	for (const [label, list] of groups) sections.push({ label, items: list });
	return sections;
}
