import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dealt } from "../deck.ts";

type Listed = Parameters<typeof dealt>[2][number];
const row = (id: string, state: Listed["state"], away = false): Listed => ({ id: id as Listed["id"], state, away });

describe("the feed's deck", () => {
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
});
