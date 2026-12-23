import assert from "node:assert/strict";
import { it } from "node:test";
import { type SessionMeta, sameSessionMeta } from "../acp-meta.ts";

it("coalesces running ACP timestamps but never delays status changes, model changes or final times", () => {
	const active: SessionMeta = {
		harness: "custom",
		model: "A",
		folder: "/project",
		status: "running",
		updatedAt: 123_000,
	};
	const chunk = { ...active, updatedAt: 124_000 };
	assert.equal(sameSessionMeta(active, chunk), true);
	assert.equal(sameSessionMeta(active, { ...chunk, updatedAt: 180_000 }), false);
	assert.equal(sameSessionMeta(active, { ...chunk, model: "B" }), false);
	for (const status of ["idle", "waiting_permission", "waiting_elicitation", "error"] as const) {
		assert.equal(sameSessionMeta(active, { ...chunk, status }), false);
		assert.equal(sameSessionMeta({ ...active, status }, { ...chunk, status }), false);
	}
});
