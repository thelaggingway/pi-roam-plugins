import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { historyRefresh } from "../history-refresh.ts";

describe("Stats range refresh", () => {
	it("loads immediately, coalesces revisions, and bounds continuous updates to a one-second wait", async (t) => {
		t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
		let calls = 0;
		const seen: number[] = [];
		const refresh = historyRefresh(
			async () => ++calls,
			(value) => seen.push(value),
		);
		refresh.changed(0);
		await Promise.resolve();
		assert.deepEqual(seen, [1]);
		refresh.changed(1);
		t.mock.timers.tick(100);
		refresh.changed(2);
		t.mock.timers.tick(149);
		assert.equal(calls, 1);
		t.mock.timers.tick(1);
		await Promise.resolve();
		assert.deepEqual(seen, [1, 2]);
		for (let revision = 3; revision < 13; revision++) {
			refresh.changed(revision);
			t.mock.timers.tick(100);
		}
		await Promise.resolve();
		assert.deepEqual(seen, [1, 2, 3]);
		refresh.changed(12);
		t.mock.timers.tick(1500);
		assert.equal(calls, 3);
	});
	it("allows a slow report to finish, queues one refresh and drops old-range responses", async (t) => {
		t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
		const pending: ((n: number) => void)[] = [];
		const seen: number[] = [];
		const refresh = historyRefresh(
			() => new Promise<number>((resolve) => pending.push(resolve)),
			(value) => seen.push(value),
		);
		refresh.changed(1);
		refresh.changed(2);
		t.mock.timers.tick(200);
		refresh.changed(3);
		assert.equal(pending.length, 1);
		pending[0]!(10);
		await Promise.resolve();
		assert.deepEqual(seen, [10]);
		assert.equal(pending.length, 2);
		refresh.changed(4);
		refresh.stop();
		pending[1]!(20);
		await Promise.resolve();
		t.mock.timers.tick(1000);
		assert.deepEqual(seen, [10]);
		assert.equal(pending.length, 2);
	});
});
