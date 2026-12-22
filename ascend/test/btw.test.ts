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
			entries: [{ message: { role: "user", content: "ignored" } }],
		});
		assert.equal(out, "What is the retry backoff?");
	});

	it("builds a clean read-only digest skipping tool results and clipping long messages", () => {
		const out = buildBtwPrompt({
			question: "Should we use exponential backoff?",
			includeContext: true,
			sessionName: "Billing",
			folder: "/work/billing",
			entries: [
				{ message: { role: "user", content: [{ type: "text", text: "Fix flaky webhook retries" }] } },
				{ message: { role: "toolResult", content: "HUGE RAW TOOL OUTPUT SHOULD BE SKIPPED" } },
				{
					message: {
						role: "assistant",
						content: [{ type: "text", text: "I updated retry.ts to retry 3 times." }],
					},
				},
			],
		});
		assert.match(out, /<btw-side-chat-context>/);
		assert.match(out, /Parent session: Billing/);
		assert.match(out, /Working folder: \/work\/billing/);
		assert.match(out, /\[User\]: Fix flaky webhook retries/);
		assert.match(out, /\[Assistant\]: I updated retry\.ts/);
		assert.doesNotMatch(out, /HUGE RAW TOOL OUTPUT/);
		assert.ok(out.endsWith("Should we use exponential backoff?"));
	});
});
