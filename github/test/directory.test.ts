import assert from "node:assert/strict";
import { it } from "node:test";
import { Directory, discover, TTL } from "../directory.ts";
import { items } from "../items.ts";

const row = (id: number) => ({
	id,
	full_name: `team/demo-${id}`,
	visibility: "private",
	description: "Short\nsummary",
	private_data: "never",
});
it("projects safe metadata, rejects invalid names, deduplicates and searches beyond 80", async () => {
	const data = await discover(async (page) =>
		JSON.stringify(
			page === 1
				? Array.from({ length: 100 }, (_, i) => row(i + 1))
				: [row(1), { ...row(9), full_name: "bad/new\nline" }, row(101)],
		),
	);
	assert.equal(data.repos.length, 101);
	assert.doesNotMatch(JSON.stringify(data), /private_data|never|bad/);
	assert.equal(items(data.repos, "github").length, 80);
	assert.deepEqual(items(data.repos, "demo-101")[0], {
		id: "101",
		label: "team/demo-101",
		alias: "demo-101",
		text: "@github:team/demo-101",
		hint: "private",
		preview: "Short summary",
	});
});
it("bounds pagination and never publishes a partial failure", async () => {
	let count = 0;
	const data = await discover(async (page) => {
		count++;
		return JSON.stringify(Array.from({ length: 100 }, (_, i) => row(page * 100 + i)));
	});
	assert.equal(count, 5);
	assert.equal(data.capped, true);
	const dir = new Directory(async (page) => {
		if (page === 2) throw Error("token detail");
		return JSON.stringify(Array(100).fill(row(1)));
	});
	assert.equal(await dir.refresh(false), false);
	assert.deepEqual(dir.snapshot().repos, []);
	assert.doesNotMatch(dir.snapshot().notice, /token detail/);
});
it("coalesces lazy requests, handles empty caches and stops retrying after failure", async (t) => {
	t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
	let calls = 0;
	const dir = new Directory(async () => {
		if (++calls === 2) throw Error("denied");
		return "[]";
	});
	await Promise.all([dir.refresh(true), dir.refresh(true)]);
	await dir.refresh(true);
	assert.equal(calls, 1);
	assert.ok(dir.snapshot().expires);
	t.mock.timers.tick(TTL + 1);
	assert.equal(dir.snapshot().expires, 0);
	await dir.refresh(true);
	await dir.refresh(true);
	assert.equal(calls, 2);
	assert.ok(dir.snapshot().blocked);
	assert.ok(await dir.refresh(false));
	assert.equal(calls, 3);
	dir.clear();
});
it("never revives results cleared during an in-flight read", async () => {
	const { promise, resolve } = Promise.withResolvers<string>();
	const dir = new Directory(() => promise);
	const pending = dir.refresh(true);
	dir.clear();
	resolve(JSON.stringify([row(1)]));
	assert.equal(await pending, false);
	assert.deepEqual(dir.snapshot().repos, []);
	assert.equal(await dir.refresh(true), false);
});
