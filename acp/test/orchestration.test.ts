import assert from "node:assert/strict";
import { it } from "node:test";
import { proposal } from "../orchestration.ts";
import { acpQueueReducer, emptyQueue, queueBlockReason } from "../queue.ts";

it("never infers a delegation from text or accepts arbitrary destinations", () => {
	for (const raw of [
		"@roam",
		{ action: "launch", preset: "@p", text: "missing name" },
		{ action: "send", text: "message", session: "unrelated" },
		{ action: "launch", preset: "@p", text: "x".repeat(12001), name: "child" },
		{ action: "read", child: "" },
	])
		assert.equal(proposal(raw, "id"), null);
	assert.deepEqual(
		proposal({ action: "launch", name: "child", preset: "@p", text: "task", workspace: "ignored" }, "id"),
		{ id: "id", action: "launch", name: "child", preset: "p", text: "task", child: "" },
	);
});
it("queued work remains blocked if another turn finishes first", () => {
	const state = acpQueueReducer(emptyQueue(), { type: "enqueue", anchor: "intended", id: "q1", text: "follow-up" });
	assert.equal(
		queueBlockReason(state, { status: "idle", connected: true, turnId: "different", turnStatus: "done" }),
		"turn-mismatch",
	);
});
