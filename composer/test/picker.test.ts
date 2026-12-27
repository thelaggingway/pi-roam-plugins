import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { THINKING_LEVELS } from "@earendil-works/pi-roam/v1/harness";
import type { ModelId, ProviderId, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { AcpProviderId } from "../../acp/contract.ts";
import type { AcpBridgeProvider } from "../../shared/acp-bridge.ts";
import { acpEffort, indexEfforts, levelsFor, pickEffort, supported } from "../efforts.ts";
import {
	buildPickerSearch,
	buildProviderTabs,
	filterPickerItems,
	groupPickerItems,
	initialTabId,
	PICKER_PAGE,
	pickerOrder,
	pickerPage,
	shortProviderLabel,
	toggleFavoritePreset,
	updateFavoriteThinking,
} from "../picker-logic.ts";
import { presetCompletion, presetDisplay, presetReference } from "../preset-labels.ts";
import { acpPreset, choiceOf, type Preset } from "../presets.ts";

const ZERO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

const MODELS: readonly ProviderRows[] = [
	{
		provider: "prov-anthropic" as ProviderId,
		name: "Anthropic",
		providerName: "anthropic",
		models: [
			{
				model: "claude-sonnet-4-6" as ModelId,
				name: "Claude Sonnet 4.6",
				reasoning: true,
				contextWindow: 200_000,
				cost: ZERO_COST,
			},
		],
	},
	{
		provider: "prov-bifrost" as ProviderId,
		name: "bifrost-opencode-go",
		providerName: "bifrost-opencode-go",
		models: [
			{
				model: "Coralbricks/deepseek-v4.1-flash" as ModelId,
				name: "DeepSeek v4.1 Flash",
				reasoning: true,
				contextWindow: 128_000,
				cost: ZERO_COST,
			},
			{
				model: "Boundless/glm-5.3-flash" as ModelId,
				name: "GLM 5.3 Flash",
				reasoning: false,
				contextWindow: 128_000,
				cost: ZERO_COST,
			},
		],
	},
];

const ACP: readonly AcpBridgeProvider[] = [
	{
		providerId: "acp-agy" as AcpProviderId,
		name: "Antigravity",
		harness: "antigravity",
		ready: true,
		statusLabel: "Ready",
		models: [{ id: "gemini-4-neon", name: "Gemini 4 Neon", thoughtLevels: ["low", "medium", "high"] }],
	},
	{
		providerId: "acp-vibe" as AcpProviderId,
		name: "Mistral Vibe",
		harness: "mistral-vibe",
		ready: true,
		statusLabel: "Ready",
		models: [{ id: "devstral-2", name: "Devstral 2", thoughtLevels: ["off", "low", "high"] }],
	},
];

const PRESETS: readonly Preset[] = [
	{ alias: "flash", provider: "prov-bifrost", model: "Coralbricks/deepseek-v4.1-flash", thinking: "low" },
];

describe("tabbed model picker logic", () => {
	it("builds horizontal tabs for Favorites, native/Bifrost providers, and bridged ACP providers", () => {
		const tabs = buildProviderTabs(MODELS, PRESETS, ACP);
		assert.deepEqual(
			tabs.map((t) => [t.kind, t.label]),
			[
				["favorites", "Favorites"],
				["native", "Anthropic"],
				["native", "opencode-go"],
				["acp", "Antigravity"],
				["acp", "Mistral Vibe"],
			],
		);
		assert.equal(shortProviderLabel("bifrost-opencode-go"), "opencode-go");
		assert.equal(shortProviderLabel("bifrost-tokenharbor---1"), "tokenharbor 1");
		assert.equal(shortProviderLabel("bifrost-tokenharbor---2"), "tokenharbor 2");
		assert.equal(
			initialTabId(tabs, {
				provider: "prov-bifrost" as ProviderId,
				model: "Boundless/glm-5.3-flash" as ModelId,
				thinking: "low",
			}),
			"native:prov-bifrost",
		);
	});

	it("filters per-tab when search is empty and across ALL native + ACP providers when searching", () => {
		const favs = filterPickerItems({
			tabId: "favorites",
			query: "",
			models: MODELS,
			presets: PRESETS,
			acpProviders: ACP,
		});
		assert.equal(favs.length, 1);
		assert.equal(favs[0]?.kind, "native");

		const acpItems = filterPickerItems({
			tabId: "acp:acp-vibe",
			query: "",
			models: MODELS,
			presets: PRESETS,
			acpProviders: ACP,
		});
		assert.equal(acpItems.length, 1);
		assert.equal(acpItems[0]?.kind, "acp");

		const crossSearch = filterPickerItems({
			tabId: "native:prov-anthropic",
			query: "devstral",
			models: MODELS,
			presets: PRESETS,
			acpProviders: ACP,
		});
		assert.equal(crossSearch.length, 1);
		assert.equal(crossSearch[0]?.kind, "acp");
	});

	it("groups multi-vendor gateway models into clean sub-sections", () => {
		const bifrostItems = filterPickerItems({
			tabId: "native:prov-bifrost",
			query: "",
			models: MODELS,
			presets: PRESETS,
		});
		const sections = groupPickerItems(bifrostItems, "", "native:prov-bifrost");
		assert.deepEqual(
			sections.map((s) => s.label),
			["Coralbricks", "Boundless"],
		);
	});

	it("reuses results across searches and ranks aliases, provider words and ACP defaults", () => {
		const search = buildPickerSearch({
			models: MODELS,
			presets: PRESETS,
			acpProviders: [...ACP, { ...ACP[0]!, providerId: "empty" as AcpProviderId, models: [] }],
		});
		const favorite = search("FLASH")[0];
		assert.equal(favorite?.key, "prov-bifrost:Coralbricks/deepseek-v4.1-flash");
		assert.equal(search("  @flash   bifrost ")[0], favorite);
		assert.equal(search("acp default")[0]?.key, "acp:empty:default");
		assert.equal(search("acp neon")[0]?.key, "acp:acp-agy:gemini-4-neon");
		assert.deepEqual(search("absent"), []);
	});

	it("uses displayed vendor order for Enter when a catalog interleaves vendors", () => {
		const tabId = "native:prov-bifrost";
		const items = filterPickerItems({ tabId, query: "", models: MODELS, presets: PRESETS });
		const third = { ...items[0]!, key: "another" };
		const sections = groupPickerItems([...items, third], "", tabId);
		assert.deepEqual(pickerOrder(sections), [items[0], third, items[1]]);
	});

	it("toggles favorite presets and updates their thinking level inline", () => {
		const added = toggleFavoritePreset(PRESETS, {
			provider: "prov-anthropic" as ProviderId,
			model: "claude-sonnet-4-6",
			thinking: "high",
		});
		assert.equal(added.length, 2);
		assert.equal(added[1]?.alias, "claude-sonnet-4-6");

		const updated = updateFavoriteThinking(added, "prov-anthropic" as ProviderId, "claude-sonnet-4-6", "xhigh");
		assert.equal(updated?.[1]?.thinking, "xhigh");

		const removed = toggleFavoritePreset(added, {
			provider: "prov-anthropic" as ProviderId,
			model: "claude-sonnet-4-6",
			thinking: "high",
		});
		assert.equal(removed.length, 1);
	});
});

it("pages a 5,000-model catalog in keyboard order without dropping split vendor groups", () => {
	const vendor = MODELS[1]!;
	const models = [
		{
			...vendor,
			models: Array.from({ length: 5000 }, (_, i) => ({
				...vendor.models[0]!,
				model: `V${i % 3}/model-${i}` as ModelId,
				name: `Model ${i}`,
			})),
		},
	];
	const tabId = `native:${vendor.provider}`;
	const options = { tabId, models, presets: [] };
	const items = filterPickerItems({ ...options, query: "" });
	const sections = groupPickerItems(items, "", tabId);
	const order = pickerOrder(sections);
	assert.equal(order.length, 5000);
	for (const limit of [PICKER_PAGE, 2 * PICKER_PAGE, 1667, 1668, 5020]) {
		const page = pickerPage(sections, limit);
		assert.deepEqual(pickerOrder(page), order.slice(0, limit));
		assert.ok(page.every((section) => section.items.length > 0));
	}
	const found = filterPickerItems({ ...options, query: "model-4999" });
	assert.equal(found.length, 1);
	assert.equal(found[0]?.key, items[4999]?.key);
});

describe("ACP presets", () => {
	const fast = acpPreset("fast", "acp-agy", "gemini-4-neon", "low");
	const deep = acpPreset("deep", "acp-agy", "gemini-4-neon", "high");
	const presets = [...PRESETS, fast, deep];
	it("retains aliases and provider thinking levels in Favorites and search", () => {
		const options = { models: MODELS, presets, acpProviders: ACP };
		assert.equal(buildProviderTabs(MODELS, presets, ACP)[0]?.count, 3);
		const favs = filterPickerItems({ ...options, tabId: "favorites", query: "" });
		assert.deepEqual(
			favs.map((item) => item.preset?.alias),
			["flash", "fast", "deep"],
		);
		const results = buildPickerSearch(options)("@deep");
		assert.equal(results.length, 1);
		assert.equal(results[0]?.preset?.acpLevel, "high");
	});
	it("keeps Mistral Vibe presets selectable alongside Antigravity, including explicit off", () => {
		const vibe = acpPreset("vibe-fast", "acp-vibe", "devstral-2", "off");
		const options = { models: MODELS, acpProviders: ACP, presets: [deep, vibe] };
		const favorites = filterPickerItems({ ...options, tabId: "favorites", query: "" });
		assert.deepEqual(
			favorites.map((item) => item.kind === "acp" && [item.acp.harness, item.modelId, item.preset?.acpLevel]),
			[
				["antigravity", "gemini-4-neon", "high"],
				["mistral-vibe", "devstral-2", "off"],
			],
		);
		const [hit] = buildPickerSearch(options)("@vibe-fast");
		assert.equal(hit?.kind, "acp");
		assert.equal(hit.acp.providerId, "acp-vibe");
		assert.deepEqual(hit.thoughtLevels, ["off", "low", "high"]);
		assert.equal(hit.preset?.acpLevel, "off");
		assert.equal(buildProviderTabs(MODELS, options.presets, ACP.slice(1))[0]?.count, 1);
	});
	it("never routes ACP aliases to a native provider, another ACP provider or an unavailable model or level", () => {
		assert.equal(choiceOf({ ...fast, model: "claude-sonnet-4-6" }, MODELS), undefined);
		const stale = [
			{ ...fast, provider: "acp:acp-vibe" },
			{ ...deep, model: "gone" },
			{ ...fast, acpLevel: "removed" },
		];
		assert.equal(buildProviderTabs(MODELS, stale, ACP)[0]?.count, 0);
		assert.equal(buildProviderTabs(MODELS, presets, [])[0]?.count, 1);
	});
});

describe("optional Composer reasoning capabilities", () => {
	const row = MODELS[1] as ProviderRows;
	const model = "Coralbricks/deepseek-v4.1-flash";
	const report = { providerName: row.name, model, levels: ["high", "low", "low", "bogus"] };
	const index = indexEfforts([[report]]);
	const allowed = levelsFor(index, MODELS, row.provider, model);
	it("matches the full provider and model pair, preserves Pi order and does not assume off", () => {
		assert.deepEqual(allowed, ["low", "high"]);
		assert.deepEqual(levelsFor(index, [{ ...row, name: "other" }], row.provider, model), THINKING_LEVELS);
		assert.deepEqual(levelsFor(index, MODELS, row.provider, "not-offered"), []);
		assert.deepEqual(
			levelsFor(
				index,
				[{ ...row, models: row.models.map((m) => ({ ...m, reasoning: false })) }],
				row.provider,
				model,
			),
			["off"],
		);
	});
	it("validates explicit picks, aliases and inherited defaults without mutating saved preferences", () => {
		const preset: Preset = { alias: "old", provider: "", model, thinking: "medium" };
		const choice = choiceOf(preset, MODELS);
		assert.ok(choice);
		assert.equal(supported(index, MODELS, choice), false);
		assert.equal(pickEffort(allowed, choice.thinking, true), undefined);
		assert.equal(pickEffort(allowed, choice.thinking, false), "low");
		assert.equal(pickEffort(allowed, "high", true), "high");
		assert.equal(pickEffort(["off"], "high", false), "off");
		assert.equal(preset.thinking, "medium");
	});
	it("replaces reports on refresh and restores native defaults on source removal or invalid data", () => {
		const levels = (reports: (typeof report)[][]) => levelsFor(indexEfforts(reports), MODELS, row.provider, model);
		assert.deepEqual(levels([[{ ...report, levels: ["off", "max", "minimal"] }]]), ["off", "minimal", "max"]);
		assert.deepEqual(levels([]), THINKING_LEVELS);
		assert.deepEqual(levels([[{ ...report, levels: ["unknown"] }]]), THINKING_LEVELS);
		assert.deepEqual(levels([[report], [{ ...report, levels: ["high", "max"] }]]), ["high"]);
		const conflict = levels([[report], [{ ...report, levels: ["max"] }]]);
		assert.equal(pickEffort(conflict, "low", false), undefined);
	});
});

describe("live preset labels", () => {
	const route = "opencode-go/hy4-flash" as ModelId;
	const p: Preset = { provider: "go", model: route, alias: "hy4f-ocgo", thinking: "high" };
	const offer = (name: string, provider = "go"): ProviderRows => ({
		...MODELS[0],
		provider: provider as ProviderId,
		name: provider,
		models: [{ ...MODELS[0].models[0], model: route, name }],
	});
	it("renames across menu, context and @ suggestions without changing pins or target", () => {
		const old = [offer("Hy4 Flash")];
		const rows = [offer("Wrong provider", "other"), offer("Hy4.1 flash")];
		assert.equal(presetDisplay(p, rows).name, "Hy4.1 flash");
		const before = presetReference(p, old),
			after = presetReference(p, rows);
		assert.equal(after.id, before.id);
		assert.equal(after.text, "@hy4f-ocgo");
		assert.match(after.hint, /Hy4\.1 flash/);
		assert.equal(after.alias, "hy4.1-flash");
		for (const q of ["hy4.1", "hy4.1-flash", "hy4.1 flash", "hy4f-ocgo"]) {
			const [hit] = presetCompletion(p, rows, q);
			assert.equal(hit.insert, "@hy4f-ocgo ");
			assert.equal(hit.hint, after.hint);
		}
		assert.deepEqual(choiceOf(p, old), choiceOf(p, rows));
		assert.equal(presetDisplay(p, [rows[0]]).name, route);
		assert.equal(presetDisplay({ ...p, provider: "" }, rows).name, "Wrong provider");
		assert.equal(presetDisplay({ ...p, provider: "acp:go" }, rows).name, route);
	});
	it("uses the live name for new favorite aliases, with collision protection", () => {
		const target = { provider: "go" as ProviderId, model: route, name: "Hy4.1 flash", thinking: "high" as const };
		const [added] = toggleFavoritePreset([], target);
		assert.equal(added.alias, "hy4.1-flash");
		assert.equal(added.model, route);
		const next = toggleFavoritePreset([added], { ...target, provider: "other" as ProviderId });
		assert.equal(next[1].alias, "hy4.1-flash-2");
	});
});

it("preserves explicit ACP effort rather than picking the first entry", () => {
	const levels = ["low", "medium", "high", "xhigh"];
	assert.equal(acpEffort("gemini-4-neon-medium", levels), "medium");
	assert.equal(acpEffort("gemini-4-neon-high", levels), "high");
	assert.equal(acpEffort("gemini-4-neon-medium", levels, "high"), "high");
	assert.equal(acpEffort("other", ["low", "high", "max"]), "high");
	assert.equal(acpEffort("other", levels, "low"), "low");
	assert.equal(acpEffort("other", []), "");
});
