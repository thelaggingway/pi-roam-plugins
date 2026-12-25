// Pure unit tests for `acp/queue.ts`: bounded FIFO follow-ups, edit/remove/pause/resume,
// holds on stop/disconnect/failure/uncertain delivery, turn-id anchoring, and no replay on restore.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AcpTranscriptItem } from "../contract.ts";
import {
	type AcpQueueAction,
	type AcpQueueState,
	type AcpQueueView,
	acpQueueReducer,
	canEnqueue,
	emptyQueue,
	lastAssistantTurn,
	MAX_QUEUE_ITEMS,
	MAX_QUEUE_TEXT,
	nextQueuedItem,
	normalizeQueueText,
	queueBlockReason,
	queueDraft,
	queueView,
	restoreQueue,
} from "../queue.ts";

const VIEW_IDLE: AcpQueueView = { connected: true, status: "idle", turnId: "t1", turnStatus: "done" };

function run(state: AcpQueueState, ...actions: AcpQueueAction[]): AcpQueueState {
	return actions.reduce(acpQueueReducer, state);
}

function queued(...ids: string[]): AcpQueueState {
	return run(emptyQueue(), ...ids.map((id) => ({ type: "enqueue" as const, id, text: `text ${id}` })));
}

function turn(id: string, role: AcpTranscriptItem["role"], status: AcpTranscriptItem["status"]): AcpTranscriptItem {
	return {
		id,
		role,
		text: "",
		thought: "",
		tools: [],
		status,
		error: "",
		createdAt: 1,
		updatedAt: 1,
	};
}

function viewOf(status: AcpTranscriptItem["status"], id = "t1", connected = true): AcpQueueView {
	return queueView(
		{ status: "idle", transcript: [turn("u1", "user", "done"), turn(id, "assistant", status)] },
		connected,
	);
}

describe("acp queue pure logic", () => {
	it("is a bounded FIFO of trimmed text follow-ups with unique ids", () => {
		assert.equal(normalizeQueueText("  hello \n"), "hello");
		assert.equal(normalizeQueueText("   "), null);
		assert.equal(normalizeQueueText("x".repeat(MAX_QUEUE_TEXT + 1)), null);
		assert.equal(normalizeQueueText("x".repeat(MAX_QUEUE_TEXT)), "x".repeat(MAX_QUEUE_TEXT));

		let state = emptyQueue();
		assert.equal(canEnqueue(state, "first", "a"), true);
		state = run(state, { type: "enqueue", id: "a", text: "  first  " }, { type: "enqueue", id: "b", text: "second" });
		assert.deepEqual(state.items, [
			{ id: "a", text: "first" },
			{ id: "b", text: "second" },
		]);
		assert.equal(canEnqueue(state, "dup", "a"), false);
		assert.equal(canEnqueue(state, "empty", ""), false);

		const before = state;
		assert.equal(run(state, { type: "enqueue", id: "c", text: "   " }), before);
		assert.equal(run(state, { type: "enqueue", id: "a", text: "dup id" }), before);
		assert.equal(run(state, { type: "enqueue", id: "", text: "blank id" }), before);

		for (let index = 0; index < MAX_QUEUE_ITEMS + 5; index++) {
			state = run(state, { type: "enqueue", id: `n${index}`, text: `item ${index}` });
		}
		assert.equal(state.items.length, MAX_QUEUE_ITEMS);
		assert.equal(state.items[0]?.id, "a");
		assert.equal(canEnqueue(state, "overflow", "z"), false);
	});

	it("edits and removes queued items without touching the in-flight one", () => {
		let state = run(queued("a", "b"), { type: "edit", id: "b", text: "  changed  " });
		assert.deepEqual(state.items, [
			{ id: "a", text: "text a" },
			{ id: "b", text: "changed" },
		]);
		// Invalid edit and unknown id are no-ops.
		assert.equal(run(state, { type: "edit", id: "b", text: "   " }), state);
		assert.equal(run(state, { type: "edit", id: "missing", text: "x" }), state);
		assert.equal(run(state, { type: "remove", id: "missing" }), state);

		state = run(state, { type: "dispatch", id: "a", view: VIEW_IDLE });
		assert.equal(state.sending, "a");
		assert.equal(run(state, { type: "edit", id: "a", text: "nope" }), state);
		assert.equal(run(state, { type: "remove", id: "a" }), state);

		state = run(state, { type: "remove", id: "b" });
		assert.deepEqual(state.items, [{ id: "a", text: "text a" }]);
		// Clearing while sending keeps only the in-flight item.
		state = run(state, { type: "enqueue", id: "c", text: "third" }, { type: "clear" });
		assert.deepEqual(state.items, [{ id: "a", text: "text a" }]);
	});

	it("sends only the head after a successful turn and advances FIFO", () => {
		let state = queued("a", "b");
		const view = viewOf("done");
		assert.equal(view.turnId, "t1");
		assert.equal(queueBlockReason(state, view), null);
		assert.deepEqual(nextQueuedItem(state, view), { id: "a", text: "text a" });

		state = run(state, { type: "dispatch", id: "a", view });
		assert.equal(state.expectedPreviousTurnId, "t1");
		assert.equal(state.sending, "a");
		assert.equal(nextQueuedItem(state, view), null);
		assert.equal(queueBlockReason(state, view), "sending");

		// The new assistant turn completed: anchor moves to it and the next item becomes eligible.
		state = run(state, { type: "sent", turnId: "t2", turnStatus: "done" });
		assert.deepEqual(state.items, [{ id: "b", text: "text b" }]);
		assert.equal(state.sending, null);
		assert.equal(state.expectedPreviousTurnId, "t2");
		assert.equal(state.hold, null);

		const afterView = viewOf("done", "t2");
		assert.deepEqual(nextQueuedItem(state, afterView), { id: "b", text: "text b" });
		// A stale view (still showing t1) must not send the next follow-up.
		assert.equal(queueBlockReason(state, view), "turn-mismatch");
		assert.equal(nextQueuedItem(state, view), null);
		assert.equal(run(state, { type: "dispatch", id: "b", view }), state);

		state = run(state, { type: "dispatch", id: "b", view: afterView });
		state = run(state, { type: "sent", turnId: "t3", turnStatus: "done" });
		assert.deepEqual(state.items, []);
		assert.equal(queueBlockReason(state, viewOf("done", "t3")), "empty");
	});

	it("holds on stop, disconnect, failure and uncertain delivery; resume releases explicitly", () => {
		// Stop while running: busy, then the cancelled turn arrives.
		let state = run(
			queued("a", "b"),
			{ type: "dispatch", id: "a", view: VIEW_IDLE },
			{ type: "hold", reason: "stopped" },
			{ type: "sent", turnId: "t2", turnStatus: "cancelled" },
		);
		assert.deepEqual(state.items, [{ id: "b", text: "text b" }]);
		assert.equal(state.sending, null);
		assert.equal(state.hold, "stopped");
		assert.equal(state.expectedPreviousTurnId, "t2");
		assert.equal(queueBlockReason(state, viewOf("done", "t2")), "held");
		// Stop without an in-flight prompt also holds.
		assert.equal(run(queued("x"), { type: "hold", reason: "stopped" }).hold, "stopped");
		state = run(state, { type: "resume" });
		assert.equal(state.hold, null);
		assert.equal(state.paused, false);
		assert.equal(state.expectedPreviousTurnId, null);
		assert.equal(queueBlockReason(state, viewOf("done", "t2")), null);

		// Disconnect with no send in flight: held until the connection returns.
		let offline = run(queued("a"), { type: "connection", connected: false });
		assert.equal(offline.hold, "disconnected");
		assert.equal(queueBlockReason(offline, viewOf("done", "t1", false)), "disconnected");
		offline = run(offline, { type: "connection", connected: true });
		assert.equal(offline.hold, null);
		assert.equal(queueBlockReason(offline, VIEW_IDLE), null);

		// Disconnect during an in-flight send: outcome unknown, never auto-cleared by reconnect.
		let uncertain = run(
			queued("a", "b"),
			{ type: "dispatch", id: "a", view: VIEW_IDLE },
			{ type: "connection", connected: false },
		);
		assert.equal(uncertain.sending, null);
		assert.equal(uncertain.hold, "uncertain");
		// The item stays queued; the person must inspect and resume explicitly.
		assert.deepEqual(
			uncertain.items.map((item) => item.id),
			["a", "b"],
		);
		uncertain = run(uncertain, { type: "connection", connected: true });
		assert.equal(uncertain.hold, "uncertain");
		assert.equal(queueBlockReason(uncertain, viewOf("done", "t2")), "held");

		// sendFailed (refused or unknown outcome) also holds as uncertain.
		const failedSend = run(queued("a"), { type: "dispatch", id: "a", view: VIEW_IDLE }, { type: "sendFailed" });
		assert.equal(failedSend.sending, null);
		assert.equal(failedSend.hold, "uncertain");
		assert.deepEqual(
			failedSend.items.map((item) => item.id),
			["a"],
		);

		// Failed or error turn holds as failed.
		const failedTurn = run(
			queued("a", "b"),
			{ type: "dispatch", id: "a", view: VIEW_IDLE },
			{ type: "sent", turnId: "t2", turnStatus: "error" },
		);
		assert.equal(failedTurn.hold, "failed");
		assert.equal(failedTurn.expectedPreviousTurnId, "t2");
		assert.equal(queueBlockReason(failedTurn, viewOf("error", "t2")), "held");
		assert.equal(queueBlockReason(failedTurn, viewOf("done", "t2")), "held");
		// Explicit resume re-anchors, but a session still in error blocks until it clears.
		const resumed = run(failedTurn, { type: "resume" });
		assert.equal(resumed.hold, null);
		assert.equal(queueBlockReason(resumed, viewOf("done", "t2")), null);
		const erroredView = { ...viewOf("done", "t2"), status: "error" as const };
		assert.equal(queueBlockReason(resumed, erroredView), "session-error");
	});

	it("rejects dispatch when the view blocks or the id is not the head", () => {
		const state = queued("a", "b");
		assert.equal(run(state, { type: "dispatch", id: "b", view: VIEW_IDLE }), state);
		assert.equal(run(state, { type: "dispatch", id: "missing", view: VIEW_IDLE }), state);
		// Streaming turn or missing turn is not eligible.
		assert.equal(run(state, { type: "dispatch", id: "a", view: viewOf("streaming") }), state);
		const emptyView: AcpQueueView = { connected: true, status: "idle", turnId: null, turnStatus: null };
		assert.equal(run(state, { type: "dispatch", id: "a", view: emptyView }), state);

		// Anchored queue refuses a different previous turn.
		const anchored = run(state, { type: "dispatch", id: "a", view: VIEW_IDLE });
		const sent = run(anchored, { type: "sent", turnId: "t2", turnStatus: "done" });
		assert.equal(sent.expectedPreviousTurnId, "t2");
		assert.equal(run(sent, { type: "dispatch", id: "b", view: VIEW_IDLE }), sent);

		// Paused, held, disconnected and busy views all refuse dispatch.
		const paused = run(state, { type: "pause" });
		assert.equal(paused.paused, true);
		assert.deepEqual(run(state, { type: "setPaused", paused: true }), paused);
		assert.equal(run(paused, { type: "setPaused", paused: true }), paused);
		assert.deepEqual(run(paused, { type: "setPaused", paused: false }), state);
		assert.equal(queueBlockReason(paused, VIEW_IDLE), "paused");
		assert.equal(nextQueuedItem(paused, VIEW_IDLE), null);
		assert.equal(run(paused, { type: "dispatch", id: "a", view: VIEW_IDLE }), paused);
		const held = run(state, { type: "hold", reason: "failed" });
		assert.equal(run(held, { type: "dispatch", id: "a", view: VIEW_IDLE }), held);
		assert.equal(run(state, { type: "dispatch", id: "a", view: { ...VIEW_IDLE, connected: false } }), state);
		for (const status of ["running", "waiting_permission", "waiting_elicitation"] as const) {
			assert.equal(run(state, { type: "dispatch", id: "a", view: { ...VIEW_IDLE, status } }), state);
			assert.equal(queueBlockReason(state, { ...VIEW_IDLE, status }), "busy");
		}
	});

	it("marks sent as uncertain when no new completed turn is observed, and ignores stray outcomes", () => {
		const sending = run(queued("a", "b"), { type: "dispatch", id: "a", view: VIEW_IDLE });
		assert.equal(sending.sending, "a");

		// Same turn id reported back means the prompt did not produce a turn: uncertain, never replayed.
		const sameTurn = run(sending, { type: "sent", turnId: "t1", turnStatus: "done" });
		assert.equal(sameTurn.sending, null);
		assert.equal(sameTurn.hold, "uncertain");
		assert.equal(sameTurn.expectedPreviousTurnId, "t1");
		assert.deepEqual(
			sameTurn.items.map((item) => item.id),
			["a", "b"],
		);
		// Missing turn id or still-streaming turn is also uncertain.
		assert.equal(run(sending, { type: "sent", turnId: null, turnStatus: null }).hold, "uncertain");
		assert.equal(run(sending, { type: "sent", turnId: "t2", turnStatus: "streaming" }).hold, "uncertain");
		// `sent`/`sendFailed` without an in-flight send are ignored.
		const idle = queued("a");
		assert.equal(run(idle, { type: "sent", turnId: "t2", turnStatus: "done" }), idle);
		assert.equal(run(idle, { type: "sendFailed" }), idle);

		// If the in-flight item was removed (impossible through reducer, but defensive), `sent` just clears sending.
		const cleared = acpQueueReducer({ ...sending, items: [] }, { type: "sent", turnId: "t2", turnStatus: "done" });
		assert.equal(cleared.sending, null);

		// Busy statuses block; streaming/cancelled/missing turn status blocks; session error blocks.
		assert.equal(queueBlockReason(queued("a"), { ...VIEW_IDLE, status: "error" }), "session-error");
		assert.equal(queueBlockReason(queued("a"), { ...VIEW_IDLE, turnStatus: "streaming" }), "turn-not-done");
		assert.equal(queueBlockReason(queued("a"), { ...VIEW_IDLE, turnStatus: "cancelled" }), "turn-not-done");
		assert.equal(queueBlockReason(queued("a"), { ...VIEW_IDLE, turnId: null, turnStatus: null }), "turn-not-done");
		assert.equal(queueBlockReason(emptyQueue(), VIEW_IDLE), "empty");
		assert.equal(queueBlockReason(queued("a"), { ...VIEW_IDLE, connected: false }), "disconnected");
	});

	it("persists and restores only valid draft items, always held with no automatic send", () => {
		const live = run(queued("a", "b", "c"), { type: "pause" }, { type: "dispatch", id: "a", view: VIEW_IDLE });
		const draft = queueDraft(live);
		assert.deepEqual(draft, {
			items: [
				{ id: "a", text: "text a" },
				{ id: "b", text: "text b" },
				{ id: "c", text: "text c" },
			],
			paused: true,
		});
		// Draft round-trips through JSON.
		const restored = restoreQueue(JSON.parse(JSON.stringify(draft.items)), draft.paused);
		assert.equal(restored.hold, "restored");
		assert.equal(restored.paused, true);
		assert.equal(restored.sending, null);
		assert.equal(restored.expectedPreviousTurnId, null);
		assert.deepEqual(
			restored.items.map((item) => item.id),
			["a", "b", "c"],
		);
		// Restoration never sends on its own.
		assert.equal(queueBlockReason(restored, VIEW_IDLE), "paused");
		assert.equal(nextQueuedItem(restored, VIEW_IDLE), null);
		assert.equal(run(restored, { type: "dispatch", id: "a", view: VIEW_IDLE }), restored);

		const unpaused = restoreQueue(draft.items);
		assert.equal(unpaused.paused, false);
		assert.equal(unpaused.hold, "restored");
		assert.equal(nextQueuedItem(unpaused, VIEW_IDLE), null);
		assert.equal(run(unpaused, { type: "dispatch", id: "a", view: VIEW_IDLE }), unpaused);
		// Explicit resume releases the hold; dispatch then anchors to the current turn.
		const ready = run(unpaused, { type: "resume" });
		assert.equal(ready.hold, null);
		assert.equal(ready.expectedPreviousTurnId, null);
		assert.deepEqual(nextQueuedItem(ready, VIEW_IDLE), { id: "a", text: "text a" });
		const dispatched = run(ready, { type: "dispatch", id: "a", view: VIEW_IDLE });
		assert.equal(dispatched.expectedPreviousTurnId, "t1");
		assert.equal(dispatched.sending, "a");

		// Reducer `restore` action matches restoreQueue and ignores garbage.
		assert.deepEqual(run(live, { type: "restore", items: draft.items, paused: false }), unpaused);
		const dirty = restoreQueue(
			[
				null,
				"string",
				{ id: "ok", text: "  fine " },
				{ id: "ok", text: "duplicate" },
				{ id: "blank", text: "   " },
				{ id: "huge", text: "x".repeat(MAX_QUEUE_TEXT + 1) },
				{ id: "", text: "no id" },
				{ id: 7, text: "bad id" },
			],
			"yes",
		);
		assert.deepEqual(dirty.items, [{ id: "ok", text: "fine" }]);
		assert.equal(dirty.paused, false);
		assert.equal(dirty.hold, "restored");
		assert.deepEqual(restoreQueue([]), emptyQueue());
		assert.deepEqual(restoreQueue([{ id: "only-bad", text: " " }]), emptyQueue());
		const many = Array.from({ length: MAX_QUEUE_ITEMS + 4 }, (_, index) => ({ id: `i${index}`, text: "x" }));
		assert.equal(restoreQueue(many).items.length, MAX_QUEUE_ITEMS);
	});

	it("derives the last assistant turn from the transcript", () => {
		assert.equal(lastAssistantTurn([]), null);
		assert.equal(lastAssistantTurn([turn("u1", "user", "done")]), null);
		const transcript = [
			turn("u1", "user", "done"),
			turn("a1", "assistant", "done"),
			turn("u2", "user", "done"),
			turn("a2", "assistant", "streaming"),
			turn("s1", "system", "done"),
		];
		assert.equal(lastAssistantTurn(transcript)?.id, "a2");
		assert.deepEqual(queueView({ status: "running", transcript }, true), {
			connected: true,
			status: "running",
			turnId: "a2",
			turnStatus: "streaming",
		});
	});
});
