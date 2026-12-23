import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	compactionPresetsFor,
	DEFAULT_RESERVE_TOKENS,
	effectiveCompactionBudget,
	parseCompactAtInput,
	reserveFromCompactAt,
} from "../compaction.ts";

describe("stats compaction budget & radial fill math", () => {
	it("fills radial against custom Compact-at threshold (e.g. 300K of 400K compact-at on a 1M window = 75%)", () => {
		const reserve = reserveFromCompactAt(1_000_000, 400_000);
		assert.equal(reserve, 600_000);

		const budget = effectiveCompactionBudget(300_000, 1_000_000, { enabled: true, reserveTokens: reserve });
		assert.equal(budget.compactAt, 400_000);
		assert.equal(budget.usedShare, 0.75);
		assert.equal(budget.level, "warning");
		assert.equal(budget.isCustom, true);
	});

	it("uses default reserve when no override is configured and switches to full window when auto-compact is off", () => {
		const def = effectiveCompactionBudget(50_000, 200_000, null);
		assert.equal(def.enabled, true);
		assert.equal(def.reserveTokens, DEFAULT_RESERVE_TOKENS);
		assert.equal(def.compactAt, 200_000 - DEFAULT_RESERVE_TOKENS);
		assert.equal(def.isCustom, false);
		assert.equal(def.level, "neutral");

		const off = effectiveCompactionBudget(190_000, 200_000, { enabled: false });
		assert.equal(off.enabled, false);
		assert.equal(off.compactAt, 200_000);
		assert.equal(off.usedShare, 0.95);
		assert.equal(off.level, "negative");
	});

	it("parses K/M/plain token inputs and rejects invalid or too-small values", () => {
		assert.equal(parseCompactAtInput("256k"), 256_000);
		assert.equal(parseCompactAtInput("400K"), 400_000);
		assert.equal(parseCompactAtInput("0.5m"), 500_000);
		assert.equal(parseCompactAtInput("180,000"), 180_000);
		assert.equal(parseCompactAtInput("500"), undefined);
		assert.equal(parseCompactAtInput("abc"), undefined);
		assert.equal(parseCompactAtInput(""), undefined);
	});

	it("generates window-appropriate presets ending with Default and Off", () => {
		const presets = compactionPresetsFor(1_000_000);
		assert.deepEqual(
			presets.map((p) => p.label),
			["128K", "256K", "400K", "600K", "Default", "Off"],
		);
	});
});
