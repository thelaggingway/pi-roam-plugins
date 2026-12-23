import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { compactionForPreset, formatPresetCompactAt, type Preset, parsePresetCompactAt } from "../presets.ts";

describe("composer @preset compaction settings", () => {
	it("parses and formats default, off, and token limits cleanly", () => {
		assert.equal(parsePresetCompactAt(""), undefined);
		assert.equal(parsePresetCompactAt("default"), undefined);
		assert.equal(parsePresetCompactAt("off"), 0);
		assert.equal(parsePresetCompactAt("256k"), 256_000);
		assert.equal(parsePresetCompactAt("0.5m"), 500_000);
		assert.equal(parsePresetCompactAt("bad"), "invalid");

		assert.equal(formatPresetCompactAt(undefined), "");
		assert.equal(formatPresetCompactAt(0), "off");
		assert.equal(formatPresetCompactAt(256_000), "256k");
		assert.equal(formatPresetCompactAt(1_000_000), "1m");
	});

	it("maps preset compactAt to Pi Roam CompactionSettings against model contextWindow", () => {
		const rows = [
			{
				provider: "p1",
				name: "bifrost",
				providerName: "bifrost",
				models: [{ model: "deepseek-v4", contextWindow: 1_000_000 }],
			},
		] as unknown as ProviderRows[];

		const base: Preset = { alias: "deep", provider: "", model: "deepseek-v4", thinking: "high" };
		assert.equal(compactionForPreset(base, rows), undefined);
		assert.deepEqual(compactionForPreset({ ...base, compactAt: 0 }, rows), { enabled: false });
		assert.deepEqual(compactionForPreset({ ...base, compactAt: 400_000 }, rows), {
			enabled: true,
			reserveTokens: 600_000,
		});
	});
});
