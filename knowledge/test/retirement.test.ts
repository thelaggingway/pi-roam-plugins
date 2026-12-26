import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, person, refused, testServer } from "@earendil-works/pi-roam/v1/testing";
import { KnowledgeSettings } from "../contract.ts";
import { empty } from "../library.ts";
import { Store } from "../server.ts";
import { SharedManager } from "../shared.ts";

it("retirement is signed-owner-only, shared-history aware, non-publishing by default and repeat safe", async (t) => {
	const srv = await testServer({ plugins: ["."] }, context);
	t.after(() => srv.close(context));
	const who = await owner(srv, context);
	const user = await srv.client(who, context);
	const note = {
		domain: "Projects" as const,
		project: "Fixture",
		title: "Match",
		body: "Approved text",
		source: `https://app.notion.com/p/${"a".repeat(32)}`,
	};
	const entry = { ...note, session: "old", version: 1, at: 1, history: [], id: "old" };
	const book = empty();
	book.enabled = true;
	book.pages = [
		entry,
		{ ...entry, title: "Missing", body: "New verified summary", id: "new", source: "Git reference" },
		{ ...entry, domain: "Personal", title: "Excluded", id: "personal" },
		{ ...entry, title: "Conflict", id: "conflict", body: "Do not overwrite" },
	];
	book.drafts = [{ ...note, title: "Draft", id: "draft", session: "old", base: 0, at: 2 }];
	await srv.host.root(async (ctx) => {
		const db = await ctx.get(Store, {});
		await db.put({ owner: who.person, data: { book, generation: 0, token: "" } }, ctx);
	}, context);
	await (await srv.client(await person(srv, { name: "Other" }, context), context)).root(async (ctx) => {
		await refused(ctx.get(KnowledgeSettings, {}));
	}, context);
	await srv.host.root(
		async (ctx) => {
			await assert.rejects(async () => {
				const api = await ctx.get(KnowledgeSettings, {});
				await api.reviewLegacy({}, ctx);
			});
		},
		context,
		{ principal: who },
	);
	await user.root(async (ctx) => {
		const manager = await ctx.get(SharedManager, {});
		const api = await ctx.get(KnowledgeSettings, {});
		const first = await manager.create(note, ctx);
		const list = () => manager.browse({ query: "", offset: 0 }, ctx);
		const scan = () => api.reviewLegacy({}, ctx);
		const review = await scan();
		assert.deepEqual(
			review.items.map((x) => x.match),
			["current", "missing", "blocked", "conflict", "blocked"],
		);
		const { token } = await manager.mint({ name: "revision", days: 1, write: true }, ctx);
		const updated = await fetch(`http://127.0.0.1:${srv.port}/x/knowledge/v1/documents/${first.id}`, {
			method: "PATCH",
			headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
			body: JSON.stringify({ ...note, version: 1, body: "Newer shared revision" }),
		});
		assert.equal(updated.status, 200);
		assert.equal((await scan()).items[0]?.match, "history");
		const watch = await api.book.watch(ctx);
		assert.equal(watch.value.remaining, 5);
		assert.ok(!JSON.stringify(watch.value).includes("Approved text"));
		await watch.stop();
		assert.equal((await list()).total, 1);
		const ref = {
			id: "new",
			generation: review.generation,
			draft: false,
			verified: true,
			source: `https://app.notion.com/p/${"b".repeat(32)}`,
		};
		for (const override of [
			{ id: "old" },
			{ id: "conflict" },
			{ id: "personal" },
			{ id: "draft", draft: true },
			{ verified: false },
			{ source: "invalid" },
			{ generation: 0 },
		])
			await assert.rejects(api.importLegacy({ ...ref, ...override }, ctx));
		assert.equal((await list()).total, 1);
		const second = await api.importLegacy(ref, ctx);
		assert.notEqual(second.id, first.id);
		assert.equal((await list()).total, 2);
		await assert.rejects(api.importLegacy(ref, ctx));
		const next = await scan();
		assert.equal(next.items[1]?.match, "current");
		const drop = { generation: next.generation, id: "new", draft: false, title: "Missing", discard: false };
		await assert.rejects(api.retireLegacy({ ...drop, id: "conflict", title: "Conflict" }, ctx));
		await assert.rejects(api.retireLegacy({ ...drop, title: "typo" }, ctx));
		await api.retireLegacy(drop, ctx);
		await assert.rejects(api.retireLegacy(drop, ctx));
		for (const row of (await scan()).items) {
			const { generation } = await scan();
			await api.retireLegacy(
				{
					generation,
					id: row.id,
					title: row.title,
					discard: !["current", "history"].includes(row.match),
					draft: row.draft,
				},
				ctx,
			);
		}
		assert.deepEqual((await scan()).items, []);
		assert.equal((await list()).items.find((r) => r.id === first.id)?.body, "Newer shared revision");
		assert.equal((await list()).total, 2);
	}, context);
	await srv.host.root(async (ctx) => {
		const db = await ctx.get(Store, {});
		const row = await db.read({ owner: who.person }, ctx);
		assert.deepEqual(row.book, { ...empty(), enabled: true });
	}, context);
});
