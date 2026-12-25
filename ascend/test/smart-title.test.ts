import assert from "node:assert/strict";
import { it } from "node:test";
import { seedTitle } from "../smart-policy.ts";
import { generateSmartTitle, TITLE_MODEL } from "../smart-title.ts";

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
