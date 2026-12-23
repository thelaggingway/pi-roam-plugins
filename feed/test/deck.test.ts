import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { actionCueOf, dealt } from "../deck.ts";

type Listed = Parameters<typeof dealt>[2][number];
const row = (id: string, state: Listed["state"], away = false): Listed => ({ id: id as Listed["id"], state, away });

describe("the feed's deck", () => {
	it("keeps exact shared matches including mixed active and settled results, dropping stale cards", () => {
		const matches = [row("a", "quiet", true), row("b", "working"), row("c", "ready")];
		const first = dealt({ feed: "all", ids: [] }, "all", matches, true);
		assert.deepEqual(first.ids, ["c", "b", "a"]);
		assert.deepEqual(dealt(first, "all", [matches[0]!], true).ids, ["a"]);
	});
	it("deals what waits on a person first, and leaves the quiet ones out", () => {
		const rows = [row("a", "working"), row("b", "quiet"), row("c", "ready"), row("d", "waiting")];
		assert.deepEqual(dealt({ feed: "you", ids: [] }, "you", rows).ids, ["d", "c", "a"]);
	});

	it("keeps its order while one is read and another joins, and starts over for another feed", () => {
		const first = dealt({ feed: "you", ids: [] }, "you", [row("a", "ready"), row("b", "ready")]);
		const read = [row("a", "quiet"), row("b", "ready")];
		assert.equal(dealt(first, "you", read), first, "the same object: nothing to render");
		assert.deepEqual(dealt(first, "you", [...read, row("c", "waiting")]).ids, ["a", "b", "c"]);
		assert.deepEqual(dealt(first, "all", read).ids, ["b", "a"]);
	});

	it("drops settled sessions from active feeds and surfaces them in the settled feed", () => {
		const first = dealt({ feed: "you", ids: [] }, "you", [row("a", "ready"), row("b", "waiting")]);
		assert.deepEqual(first.ids, ["b", "a"]);
		const afterSettle = dealt(first, "you", [row("a", "ready", true), row("b", "waiting")]);
		assert.deepEqual(afterSettle.ids, ["b"]);
		const settledFeed = dealt({ feed: "settled", ids: [] }, "settled", [
			row("a", "ready", true),
			row("b", "waiting", false),
		]);
		assert.deepEqual(settledFeed.ids, ["a"]);
	});

	it("maps every session state to an explicit next-action cue and includes manually unread sessions in For you", () => {
		assert.deepEqual(actionCueOf("waiting", false), { label: "Needs your answer", tone: "wait" });
		assert.deepEqual(actionCueOf("failed", false), { label: "Review failure", tone: "fail" });
		assert.deepEqual(actionCueOf("ready", false), { label: "Review result", tone: "ready" });
		assert.deepEqual(actionCueOf("quiet", false, true), { label: "Review result", tone: "ready" });
		assert.deepEqual(actionCueOf("working", false), { label: "Running", tone: "live" });
		assert.deepEqual(actionCueOf("quiet", true), { label: "Settled", tone: "muted" });
		assert.deepEqual(actionCueOf("quiet", false), { label: "No action", tone: "muted" });
		const unreadRow: Listed = { id: "u" as Listed["id"], state: "quiet", away: false, unread: true };
		assert.deepEqual(dealt({ feed: "you", ids: [] }, "you", [row("a", "working"), unreadRow]).ids, ["u", "a"]);
	});
});
