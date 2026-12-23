import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBtwPrompt, buildHandoffDraft, extractBtwDigestLines } from "../btw-digest.ts";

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

	it("strictly enforces the 8,000-char digest cap even with giant tool paths or a huge newest message", () => {
		const giantPath = `/repo/${"segment/".repeat(500)}file.ts`;
		const lines = extractBtwDigestLines([
			{
				kind: "pi.assistant",
				model: [
					{
						role: "assistant",
						content: [
							{ type: "text", text: "x".repeat(12_000) },
							{ type: "toolCall", name: "edit", arguments: { path: giantPath } },
						],
					},
				],
			},
			...Array.from({ length: 40 }, (_, i) => ({
				kind: "pi.input",
				model: [{ role: "user", content: `turn-${i} ${"y".repeat(650)}` }],
			})),
		]);
		const total = lines.join("\n").length;
		assert.ok(total <= 8_000, `Expected <= 8000 chars, got ${total}`);
		assert.ok(lines.length > 0);
	});

	it("builds an editable cross-model handoff draft reusing the bounded digest", () => {
		const draft = buildHandoffDraft({
			sessionName: "Payment webhooks",
			folder: "/work/api",
			entries: [
				{ kind: "pi.input", model: [{ role: "user", content: "Add idempotency keys" }] },
				{ kind: "pi.assistant", model: [{ role: "assistant", content: "Updated handler.ts" }] },
			],
		});
		assert.match(draft, /Continuing work from session "Payment webhooks"/);
		assert.match(draft, /Source folder: \/work\/api/);
		assert.match(draft, /\[User\]: Add idempotency keys/);
		assert.match(draft, /\[Assistant\]: Updated handler\.ts/);
		assert.match(draft, /Next objective:/);
	});
});
