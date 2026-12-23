import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { backoffDelayMs, isTransientModelError } from "../worker.ts";

describe("auto-continue classifier and backoff", () => {
	it("classifies transient network/rate-limit errors while rejecting permanent failures", () => {
		assert.equal(isTransientModelError("HTTP 429 Too Many Requests: rate limit exceeded"), true);
		assert.equal(isTransientModelError("503 Service Unavailable"), true);
		assert.equal(isTransientModelError("Error: read ECONNRESET"), true);
		assert.equal(isTransientModelError("provider overloaded_error"), true);

		assert.equal(isTransientModelError("401 Unauthorized: invalid_api_key"), false);
		assert.equal(isTransientModelError("403 Forbidden"), false);
		assert.equal(isTransientModelError("maximum context length exceeded"), false);
		assert.equal(isTransientModelError("Request aborted by user"), false);
		assert.equal(isTransientModelError(""), false);
	});

	it("computes bounded exponential backoff", () => {
		assert.equal(backoffDelayMs(5, 0), 5_000);
		assert.equal(backoffDelayMs(5, 1), 10_000);
		assert.equal(backoffDelayMs(5, 2), 20_000);
		assert.equal(backoffDelayMs(30, 5), 120_000);
	});
});
