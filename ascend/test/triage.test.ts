// What a person keeps about their sessions on a real Pi: each one's own, one level of nesting, tabs in order, groups
// that leave their sessions behind.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import {
	owner as machineOwner,
	type PagePerson,
	person,
	refused,
	type TestServer,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { MyTriage } from "../contract.ts";

let t: TestServer;
let owner: PagePerson;
let ann: PagePerson;
const [a, b, c] = Array.from({ length: 3 }, () => uuidv7() as SessionId) as [SessionId, SessionId, SessionId];

before(async () => {
	t = await testServer({ plugins: [fileURLToPath(new URL("../../", import.meta.url))] }, context);
	owner = await machineOwner(t, context);
	ann = await person(t, { name: "Ann" }, context);
});
after(() => t?.close(context));

const until = async (done: () => boolean) => {
	for (const end = Date.now() + 5000; !done(); await new Promise((next) => setTimeout(next, 10)))
		if (Date.now() > end) throw new Error("it never came");
};

it("keeps each person's own, and nothing of a row that says nothing", async () => {
	await (await t.client(owner, context)).root(async (ctx) => {
		const mine = await ctx.get(MyTriage, {});
		await mine.set({ session: a, pinned: true }, ctx);
		await until(() => mine.rows.value[0]?.pinned === true);
		await mine.set({ session: a, settled: true }, ctx);
		await until(() => (mine.rows.value[0]?.settledAt ?? 0) > 0);
		assert.equal(mine.rows.value[0]?.pinned, false);
		assert.ok((mine.rows.value[0]?.settledAt ?? 0) > 0);
		await (await t.client(ann, context)).root(async (hers) => {
			assert.deepEqual((await hers.get(MyTriage, {})).rows.value, []);
		}, context);
		await mine.set({ session: a, pinned: false, settled: false }, ctx);
		await until(() => mine.rows.value.length === 0);
	}, context);
});

it("nests one level deep, and gives tabs their order", async () => {
	await (await t.client(owner, context)).root(async (ctx) => {
		const mine = await ctx.get(MyTriage, {});
		await mine.set({ session: b, parent: a }, ctx);
		await refused(mine.set({ session: c, parent: b }, ctx), "invalid");
		await refused(mine.set({ session: a, parent: c }, ctx), "invalid");
		await refused(mine.set({ session: c, parent: c }, ctx), "invalid");
		await mine.set({ session: b, parent: "" }, ctx);
		for (const session of [c, a]) await mine.set({ session, tab: true }, ctx);
		await mine.set({ session: c, tab: true }, ctx);
		await until(() => mine.rows.value.length === 2);
		assert.deepEqual(
			[...mine.rows.value].sort((x, y) => x.tab - y.tab).map(({ session }) => session),
			[c, a],
			"opened again, a tab stays where it is",
		);
		for (const session of [c, a]) await mine.set({ session, tab: false }, ctx);
	}, context);
});

it("groups are flat, a person's own, and leave their sessions when they go", async () => {
	await (await t.client(owner, context)).root(async (ctx) => {
		const mine = await ctx.get(MyTriage, {});
		const { id } = await mine.saveGroup({ name: " Release ", color: "blue" }, ctx);
		await mine.set({ session: a, group: id, pinned: true }, ctx);
		await mine.set({ session: b, group: id }, ctx);
		await mine.saveGroup({ id, name: "Ship", color: "red" }, ctx);
		await until(() => mine.groups.value[0]?.name === "Ship");
		assert.deepEqual(mine.groups.value, [{ id, name: "Ship", color: "red" }]);
		await (await t.client(ann, context)).root(async (hers) => {
			await refused((await hers.get(MyTriage, {})).set({ session: a, group: id }, hers), "invalid");
		}, context);
		await mine.dropGroup({ id }, ctx);
		await until(() => mine.groups.value.length === 0 && mine.rows.value.length === 1);
		assert.deepEqual([mine.rows.value[0]?.session, mine.rows.value[0]?.group], [a, ""]);
	}, context);
});

it("keeps per-person manual labels, trims and deduplicates them, and clears cleanly", async () => {
	await (await t.client(owner, context)).root(async (ctx) => {
		const mine = await ctx.get(MyTriage, {});
		await mine.setLabels({ session: a, labels: [" #urgent ", "backend", "URGENT"] }, ctx);
		await until(() => mine.labels.value.length === 2);
		assert.deepEqual(mine.labels.value.map((row) => row.label).sort(), ["backend", "urgent"]);
		await (await t.client(ann, context)).root(async (hers) => {
			assert.deepEqual((await hers.get(MyTriage, {})).labels.value, []);
		}, context);
		await mine.setLabels({ session: a, labels: [] }, ctx);
		await until(() => mine.labels.value.length === 0);
	}, context);
});

it("links and clears per-person BTW side chat sessions cleanly", async () => {
	await (await t.client(owner, context)).root(async (ctx) => {
		const mine = await ctx.get(MyTriage, {});
		await mine.setBtw({ parent: a, btw: b }, ctx);
		await until(() => mine.btwLinks.value.length === 1);
		assert.deepEqual(mine.btwLinks.value, [{ parent: a, btw: b }]);
		await (await t.client(ann, context)).root(async (hers) => {
			assert.deepEqual((await hers.get(MyTriage, {})).btwLinks.value, []);
		}, context);
		await mine.setBtw({ parent: a }, ctx);
		await until(() => mine.btwLinks.value.length === 0);
	}, context);
});

it("persists an early wake without erasing a new snooze", async () => {
	await (await t.client(owner, context)).root(async (ctx) => {
		const mine = await ctx.get(MyTriage, {});
		const until = Date.now() + 60000;
		await mine.set({ session: c, snoozedUntil: until }, ctx);
		await mine.wake({ session: c, until: until - 1 }, ctx);
		assert.equal(mine.rows.value.find((r) => r.session === c)?.snoozedUntil, until);
		await mine.wake({ session: c, until }, ctx);
		assert.ok(!mine.rows.value.find((r) => r.session === c)?.snoozedUntil);
	}, context);
});

it("saves private rules, schedules once and preserves manual edits during reclassification", async () => {
	const { defaults } = await import("../smart-config.ts");
	const { TriageStore } = await import("../triage.server.ts");
	const json = JSON.stringify({ ...defaults, labels: true });
	const key = { person: owner.person, session: uuidv7() as SessionId };
	await (await t.client(ann, context)).root(async (ctx) => {
		const mine = await ctx.get(MyTriage, {});
		assert.equal(mine.smart.value, "");
		await refused(mine.saveSmart({ json }, ctx), "invalid");
	}, context);
	await (await t.client(owner, context)).root(async (ctx) => {
		const mine = await ctx.get(MyTriage, {});
		await refused(mine.saveSmart({ json: "{}" }, ctx), "invalid");
		await mine.saveSmart({ json }, ctx);
		await until(() => mine.smart.value === json);
		await t.host.root(async (root) => {
			const store = await root.get(TriageStore, {});
			const schedule = async (entry: number) => (await store.smartState({ ...key, entry }, root)).due;
			assert.equal(await schedule(1), true);
			assert.equal(await schedule(1), false);
			const apply = (entry: number) =>
				store.applySmart({ ...key, entry, json, suggested: ["Debugging", "Design", "made up"] }, root);
			await apply(1);
			await until(() => mine.labels.value.filter((r) => r.session === key.session).length === 2);
			await mine.setLabels({ session: key.session, labels: ["custom", "Design"] }, ctx);
			for (let i = 2; i <= 5; i++) assert.equal(await schedule(i), false);
			assert.equal(await schedule(6), true);
			await apply(6);
			const result = await store.snapshot({ person: key.person }, root);
			assert.deepEqual(
				result.labels
					.filter((r) => r.session === key.session)
					.map((r) => r.label)
					.sort(),
				["Design", "custom"],
			);
		}, context);
	}, context);
});
