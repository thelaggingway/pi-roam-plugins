import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { contextSources, resolveContextWindow, usageFromViewEntries } from "../view-usage.ts";

describe("stats live transcript fallback & context window resolution", () => {
	it("waits for Stats and releases the transcript and catalog independently", () => {
		assert.deepEqual(contextSources(undefined), { view: false, models: false });
		assert.deepEqual(contextSources([]), { view: true, models: true });
		assert.deepEqual(contextSources([{ contextWindow: 0 }]), { view: false, models: true });
		assert.deepEqual(contextSources([{ contextWindow: 0 }, { contextWindow: 200000 }]), {
			view: false,
			models: false,
		});
	});

	it("extracts real context tokens, breakdown, and spend directly from ConversationView entries", () => {
		const entries = [
			{ model: [{ role: "user", content: "hi" }] },
			{
				model: [
					{
						role: "assistant",
						provider: "bifrost",
						model: "Boundless/deepseek-v4.1-flash",
						usage: {
							input: 400,
							output: 1200,
							reasoning: 800,
							cacheRead: 8200,
							cacheWrite: 2000,
							totalTokens: 11800,
							cost: { total: 0.0042 },
						},
					},
				],
			},
		];
		const sum = usageFromViewEntries(entries);
		assert.equal(sum.used, 11800);
		assert.equal(sum.input, 400);
		assert.equal(sum.output, 1200);
		assert.equal(sum.reasoning, 800);
		assert.equal(sum.cacheRead, 8200);
		assert.equal(sum.cacheWrite, 2000);
		assert.equal(sum.cost, 0.0042);
		assert.equal(sum.replyCount, 1);
		assert.equal(sum.lastModel, "Boundless/deepseek-v4.1-flash");
	});

	it("resolves contextWindow from active model or fallback transcript model when stats has 0 rows", () => {
		const rows = [
			{
				provider: "prov-1",
				name: "bifrost",
				providerName: "bifrost",
				models: [{ model: "Boundless/deepseek-v4.1-flash", contextWindow: 1_000_000 }],
			},
		] as unknown as ProviderRows[];

		const active = { provider: "prov-1", model: "Boundless/deepseek-v4.1-flash", thinking: "low" } as ModelChoice;
		assert.equal(resolveContextWindow(0, rows, active), 1_000_000);
		assert.equal(resolveContextWindow(0, rows, null, "Boundless/deepseek-v4.1-flash"), 1_000_000);
		assert.equal(resolveContextWindow(200_000, rows, active), 200_000);
	});
});
