// Pure data & ranking logic for the horizontal-tabbed Model Picker (providers, favorites/@presets,
// inline reasoning levels, and Architecture-C ACP launch tabs). Tested directly without DOM.

import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ModelInfo, ProviderId, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { AcpBridgeProvider } from "../shared/acp-bridge.ts";
import { acpKey, choiceOf, freeAlias, PRESETS_MAX, type Preset } from "./presets.ts";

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
	readonly preset?: Preset;
	readonly modelId: string;
	readonly modelName: string;
	readonly description: string | undefined;
	readonly thoughtLevels: readonly string[];
};

export type PickerItem = NativePickerItem | AcpPickerItem;

/** Produces a short, readable tab label (e.g. `bifrost-opencode-go` → `opencode-go`, `bifrost-tokenharbor---1` → `tokenharbor 1`). */
export function shortProviderLabel(name: string): string {
	const trimmed = name.trim();
	const stripped = /^bifrost[-_]/i.test(trimmed) ? trimmed.replace(/^bifrost[-_]/i, "") : trimmed;
	return stripped.replace(/-{2,}/g, " ").trim() || "Provider";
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
	target: {
		readonly name?: string;
		readonly provider: ProviderId;
		readonly model: string;
		readonly thinking: ThinkingLevel;
	},
): Preset[] {
	const existing = findPreset(presets, target.provider, target.model);
	if (existing !== undefined) {
		return presets.filter((p) => p !== existing);
	}
	if (presets.length >= PRESETS_MAX) return [...presets];
	return [
		...presets,
		{
			alias: freeAlias(target.name || target.model, presets),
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
	const offeredFavCount = presets.filter(
		(preset) => choiceOf(preset, models) !== undefined || acpFavorite(preset, acpProviders),
	).length;
	const tabs: PickerTab[] = [{ id: "favorites", kind: "favorites", label: "Favorites", count: offeredFavCount }];
	const nativeTabs: Extract<PickerTab, { kind: "native" }>[] = [];
	for (const row of models) {
		if (row.models.length === 0) continue;
		const fullName = row.name || row.providerName || "Provider";
		nativeTabs.push({
			id: `native:${row.provider}`,
			kind: "native",
			provider: row.provider,
			label: shortProviderLabel(fullName),
			fullName,
			count: row.models.length,
		});
	}
	nativeTabs.sort(
		(a, b) =>
			a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" }) ||
			a.fullName.localeCompare(b.fullName),
	);
	tabs.push(...nativeTabs);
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

type Catalog = {
	readonly models: readonly ProviderRows[];
	readonly presets: readonly Preset[];
	readonly acpProviders?: readonly AcpBridgeProvider[];
};

/** Build only on entering search. Further keystrokes reuse the labels, preset matches and item objects. */
export function buildPickerSearch({ models, presets, acpProviders = [] }: Catalog) {
	const index: { item: PickerItem; name: string; text: string; boost: number }[] = [];
	for (const row of models) {
		const label = row.name || row.providerName || "Provider";
		const providerLabel = shortProviderLabel(label);
		for (const model of row.models) {
			const preset = findPreset(presets, row.provider, model.model);
			index.push({
				item: {
					kind: "native",
					key: `${row.provider}:${model.model}`,
					provider: row.provider,
					providerLabel,
					model,
					subGroup: null,
					preset,
				},
				name: model.name.toLowerCase(),
				text: `${model.name} ${model.model} ${label} ${preset ? `@${preset.alias}` : ""}`.toLowerCase(),
				boost: preset ? 10 : 0,
			});
		}
	}
	for (const acp of acpProviders) {
		const entries = acpItems(acp, true, presets);
		// Index additional aliases separately: one ACP model may have a fast and a deep preset.
		for (const preset of presets) {
			if (preset.provider !== acpKey(acp.providerId) || entries.some((item) => item.preset === preset)) continue;
			const favorite = acpFavorite(preset, [acp]);
			if (favorite) entries.push(favorite);
		}
		for (const item of entries) {
			const name = item.modelId === "" ? acp.name : item.modelName;
			index.push({
				item,
				name: name.toLowerCase(),
				text: `${name} ${item.modelId || "default"} ${acp.name} ${acp.harness} acp ${item.preset ? `@${item.preset.alias}` : ""}`.toLowerCase(),
				boost: 0,
			});
		}
	}
	return (query: string): PickerItem[] => {
		const words = query.trim().toLowerCase().split(/\s+/);
		const joined = words.join(" ");
		const scored: { score: number; item: PickerItem }[] = [];
		for (const { item, name, text, boost } of index) {
			if (!words.every((word) => text.includes(word))) continue;
			const score = name === joined ? 100 : name.startsWith(joined) ? 80 : name.includes(joined) ? 60 : 30;
			scored.push({ score: score + boost, item });
		}
		return scored.sort((a, b) => b.score - a.score).map(({ item }) => item);
	};
}

/** Browse one tab or search all providers, using the panel's index when available. */
export function filterPickerItems({
	tabId,
	query,
	models,
	presets,
	acpProviders = [],
	search,
}: Catalog & {
	readonly tabId: string;
	readonly query: string;
	readonly search?: ReturnType<typeof buildPickerSearch> | undefined;
}): PickerItem[] {
	if (query.trim() !== "") return (search ?? buildPickerSearch({ models, presets, acpProviders }))(query);
	if (tabId === "favorites") {
		const favs: PickerItem[] = [];
		for (const preset of presets) {
			const acp = acpFavorite(preset, acpProviders);
			if (acp) {
				favs.push(acp);
				continue;
			}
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
		return acpItems(acp, false, presets);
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

function favoriteFor(acp: AcpBridgeProvider, model: string, presets: readonly Preset[]) {
	const preset = presets.find((p) => p.provider === acpKey(acp.providerId) && p.model === model);
	return preset ? { preset } : {};
}
function acpFavorite(preset: Preset, providers: readonly AcpBridgeProvider[]): AcpPickerItem | undefined {
	const acp = providers.find((p) => acpKey(p.providerId) === preset.provider);
	const model = acp?.models.find((m) => m.id === preset.model);
	if (!acp || !model || (preset.acpLevel && !model.thoughtLevels?.includes(preset.acpLevel))) return;
	return {
		kind: "acp",
		key: `fav:${preset.alias}`,
		acp,
		modelId: model.id,
		modelName: model.name,
		description: acp.name,
		thoughtLevels: model.thoughtLevels ?? [],
		preset,
	};
}
function acpItems(acp: AcpBridgeProvider, searching: boolean, presets: readonly Preset[]): AcpPickerItem[] {
	if (acp.models.length === 0) {
		return [
			{
				kind: "acp",
				key: `acp:${acp.providerId}:default`,
				acp,
				modelId: "",
				modelName: searching ? `${acp.name} (default)` : `Start ${acp.name} session`,
				description: searching
					? acp.statusLabel
					: acp.ready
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
			...favoriteFor(acp, m.id, presets),
			modelName: m.name,
			description: m.description,
			thoughtLevels: m.thoughtLevels ?? [],
		}),
	);
}

/** Keyboard selection follows rendered sections, including interleaved vendors. */
export function pickerOrder(sections: readonly { readonly items: readonly PickerItem[] }[]): readonly PickerItem[] {
	return sections.length === 1 ? sections[0]!.items : sections.flatMap((section) => section.items);
}

// About two viewports, including short rows. Preserve group boundaries and the global keyboard order.
export const PICKER_PAGE = 24;

export function pickerPage(sections: ReturnType<typeof groupPickerItems>, limit: number) {
	const visible: typeof sections = [];
	for (const section of sections) {
		if (limit <= 0) break;
		visible.push(section.items.length <= limit ? section : { ...section, items: section.items.slice(0, limit) });
		limit -= section.items.length;
	}
	return visible;
}
