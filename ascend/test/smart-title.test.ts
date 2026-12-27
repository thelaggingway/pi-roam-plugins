import assert from "node:assert/strict";
import { it } from "node:test";
import { defaults } from "../smart-config.ts";
import { seedTitle } from "../smart-policy.ts";
import { classifyWithLlm, generateSmartTitle, TITLE_MODEL } from "../smart-title.ts";

it("uses the pinned Boundless model, rejects malformed titles and never falls back", async () => {
	const choice = { provider: "boundless", model: TITLE_MODEL };
	let calls = 0;
	let text = "“Review Smart Labels”";
	const models = {
		getAvailable: async () => [{ provider: choice.provider, id: choice.model }],
		streamSimple: () => {
			calls++;
			return { result: async () => ({ stopReason: "stop", content: [{ type: "text", text }] }) };
		},
	} as unknown as Parameters<typeof generateSmartTitle>[0];
	assert.equal(await generateSmartTitle(models, choice, "Test"), "Review Smart Labels");
	text = "A title\nand commentary";
	assert.equal(await generateSmartTitle(models, choice, "Test"), undefined);
	assert.equal(await generateSmartTitle(models, { ...choice, model: "other" }, "Test"), undefined);
	assert.equal(await generateSmartTitle(models, { ...choice, provider: "other" }, "Test"), undefined);
	assert.equal(calls, 2);
	assert.equal(seedTitle("  Demo\n  Session  "), "Demo Session");
	assert.equal(seedTitle(`${"a".repeat(99)}🚀`), "a".repeat(99));
});

it("reports safe failure categories without returning provider messages", async () => {
	const choice = { provider: "boundless", model: TITLE_MODEL };
	const issues: string[] = [];
	for (const kind of ["unavailable", "invalid", "length", "request"]) {
		const models = {
			getAvailable: async () => (kind === "unavailable" ? [] : [{ provider: choice.provider, id: choice.model }]),
			streamSimple: () => ({
				result: async () => {
					if (kind === "request") throw new Error("sensitive provider data");
					return { stopReason: kind === "length" ? "length" : "stop", content: [] };
				},
			}),
		} as unknown as Parameters<typeof generateSmartTitle>[0];
		assert.equal(
			await generateSmartTitle(models, choice, "Example", undefined, (issue) => issues.push(issue)),
			undefined,
		);
	}
	assert.deepEqual(issues, ["unavailable", "invalid", "length", "request"]);
});

it("supports custom utility models for titles and structured JSON fallback labeling", async () => {
	const custom = { provider: "bifrost-1", model: "Lyber/hy4-flash-abliterated", custom: true as const };
	const models = {
		getAvailable: async () => [{ provider: custom.provider, id: custom.model }],
		streamSimple: (_m: unknown, req: { systemPrompt?: string }) => ({
			result: async () => ({
				stopReason: "stop",
				content: [
					{
						type: "text",
						text: req.systemPrompt?.includes("Allowed labels:")
							? '```json\n{"labels":[{"name":"Debugging","confidence":0.92},{"name":"Ascend","confidence":0.8},{"name":"LowScore","confidence":0.2},{"name":"Invented","confidence":0.99}]}\n```'
							: "Fix ACP smart labels",
					},
				],
			}),
		}),
	} as unknown as Parameters<typeof generateSmartTitle>[0];
	assert.equal(await generateSmartTitle(models, custom, "Fix ACP labels"), "Fix ACP smart labels");
	const labels = await classifyWithLlm(models, custom, "Fix ACP labels in Ascend", {
		...defaults,
		labels: true,
		threshold: 0.65,
		limit: 3,
	});
	assert.deepEqual(labels, ["Debugging", "Ascend"]);
});
