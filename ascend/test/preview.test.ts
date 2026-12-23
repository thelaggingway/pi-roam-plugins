import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizePreviewUrl } from "../preview-url.ts";

describe("preview side pane URL validation", () => {
	it("accepts http/https URLs and localhost/domain shorthands", () => {
		assert.equal(normalizePreviewUrl("https://example.com/app"), "https://example.com/app");
		assert.equal(normalizePreviewUrl("http://127.0.0.1:8799/"), "http://127.0.0.1:8799/");
		assert.equal(normalizePreviewUrl("localhost:3000/docs"), "http://localhost:3000/docs");
		assert.equal(normalizePreviewUrl("127.0.0.1:5173"), "http://127.0.0.1:5173/");
		assert.equal(normalizePreviewUrl("example.com"), "https://example.com/");
	});

	it("blocks javascript:, data:, file:, blob:, and empty inputs", () => {
		assert.equal(normalizePreviewUrl(""), undefined);
		assert.equal(normalizePreviewUrl("javascript:alert(1)"), undefined);
		assert.equal(normalizePreviewUrl("JAVASCRIPT:alert(1)"), undefined);
		assert.equal(normalizePreviewUrl("data:text/html,<script>alert(1)</script>"), undefined);
		assert.equal(normalizePreviewUrl("file:///etc/passwd"), undefined);
		assert.equal(normalizePreviewUrl("blob:https://example.com/123"), undefined);
	});
});
