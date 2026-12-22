import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBtwPrompt } from "../btw-digest.ts";

describe("side chat (BTW) context digest", () => {
	it("returns raw question when includeContext is false", () => {
		const out = buildBtwPrompt({
			question: "  What is the retry backoff?  ",
			includeContext: false,
			sessionName: "Billing",
			folder: "/repo",
			entries: [{ kind: "pi.input", model: [{ role: "user", content: "ignored" }] }],
		});
		assert.equal(out, "What is the retry backoff?");
	});

	it("parses Pi Roam EntryRecord model messages, strips sender envelopes, keeps tool file hints, skips tool results", () => {
		const out = buildBtwPrompt({
			question: "Should we use exponential backoff?",
			includeContext: true,
			sessionName: "Billing",
			folder: "/work/billing",
			entries: [
				{
					kind: "pi.compaction",
					model: [{ role: "user", content: "Earlier we migrated webhooks to SQLite." }],
				},
				{
					kind: "pi.input",
					model: [
						{
							role: "user",
							content: [
								{ type: "text", text: '<sender kind="person" name="Yash"/>' },
								{ type: "text", text: "Fix flaky webhook retries" },
							],
						},
					],
				},
				{
					kind: "pi.assistant",
					model: [
						{
							role: "assistant",
							content: [
								{ type: "text", text: "I updated retry.ts to retry 3 times." },
								{ type: "toolCall", name: "edit", arguments: { path: "src/retry.ts" } },
							],
						},
					],
				},
				{
					kind: "pi.tool-result",
					model: [{ role: "toolResult", content: "HUGE RAW TOOL OUTPUT SHOULD BE SKIPPED" }],
				},
			],
		});
		assert.match(out, /<btw-side-chat-context>/);
		assert.match(out, /Parent session: Billing/);
		assert.match(out, /Working folder: \/work\/billing/);
		assert.match(out, /\[Summary\]: Earlier we migrated webhooks to SQLite\./);
		assert.match(out, /\[User\]: Fix flaky webhook retries/);
		assert.doesNotMatch(out, /<sender /);
		assert.match(out, /\[Assistant\]: I updated retry\.ts to retry 3 times\. \[tools: edit\(src\/retry\.ts\)\]/);
		assert.doesNotMatch(out, /HUGE RAW TOOL OUTPUT/);
		assert.ok(out.endsWith("Should we use exponential backoff?"));
	});
});
