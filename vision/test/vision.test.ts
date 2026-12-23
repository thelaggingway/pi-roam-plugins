import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Api, Model } from "@earendil-works/pi-roam/v1/worker";
import { mimeTypeForImagePath, selectVisionModel } from "../worker.ts";

function fakeModel(provider: string, id: string, input: ("text" | "image")[]): Model<Api> {
	return {
		id,
		name: id,
		api: "openai-completions",
		provider,
		baseUrl: "https://example.invalid",
		reasoning: false,
		input,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 128_000,
		maxTokens: 4096,
	};
}

describe("vision bridge model selection and MIME detection", () => {
	it("detects supported image MIME types", () => {
		assert.equal(mimeTypeForImagePath("/tmp/a.PNG"), "image/png");
		assert.equal(mimeTypeForImagePath("shot.webp"), "image/webp");
		assert.equal(mimeTypeForImagePath("notes.txt"), undefined);
	});

	it("skips text-only models and honors preferred vision model overrides", () => {
		const models = [
			fakeModel("bifrost", "deepseek-v3", ["text"]),
			fakeModel("bifrost", "gemini-2.5-flash", ["text", "image"]),
			fakeModel("anthropic", "claude-sonnet-4", ["text", "image"]),
		];
		assert.equal(selectVisionModel(models, "")?.id, "gemini-2.5-flash");
		assert.equal(selectVisionModel(models, "anthropic/claude-sonnet-4")?.id, "claude-sonnet-4");
		assert.equal(selectVisionModel(models, "sonnet")?.id, "claude-sonnet-4");
		assert.equal(selectVisionModel([models[0]!], ""), undefined);
	});
});
