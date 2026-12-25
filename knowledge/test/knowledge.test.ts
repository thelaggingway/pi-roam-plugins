import assert from "node:assert/strict";
import { createServer } from "node:http";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, sessionOf, Workspace } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, person, refused, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { Agent, type Note, Notebook } from "../contract.ts";
import { empty, propose, recall, save } from "../library.ts";

const note: Note = {
	domain: "Infrastructure",
	project: "Pi Roam",
	title: "Fleet",
	body: "Preserve worktrees.",
	source: "Runbook 1",
};
it("deduplicates, rejects obvious secrets and stale edits, keeps three older revisions", () => {
	const b = empty();
	assert.throws(() => propose(b, note, "s", "d", 1));
	b.enabled = true;
	assert.throws(() => propose(b, { ...note, body: "password=example" }, "s", "d", 1));
	propose(b, note, "s", "d", 1);
	assert.equal(propose(b, note, "s", "e", 2), "d");
	assert.equal(recall(b, { query: "Fleet" }).pages.length, 0);
	save(b, note, 0, "p", 3, "d");
	assert.equal(b.drafts.length, 0);
	assert.throws(() => save(b, { ...note, title: " fleet " }, 0, "q", 4));
	for (let i = 1; i <= 6; i++) save(b, { ...note, body: `update ${i}` }, i, "x", i + 3, undefined, "p");
	assert.equal(b.pages.length, 1);
	assert.equal(b.pages[0]?.history.length, 3);
	assert.equal(recall(b, { query: "worktrees" }).pages.length, 0);
	assert.equal(recall(b, { query: "fleet", project: "other" }).pages.length, 0);
});
it("admits only owner, treats agent captures as drafts, checks sharing and persists after restart", async (t) => {
	let srv = await testServer({ plugins: ["."] }, context);
	t.after(() => srv.close(context));
	const { pi } = await thingsStore(srv.host, context);
	const who = await owner(srv, context);
	const visitor = await person(srv, { name: "Other", in: [pi], role: "editor" }, context);
	await (await srv.client(visitor, context)).root(async (ctx) => {
		await refused(ctx.get(Notebook, {}));
	}, context);
	const user = await srv.client(who, context);
	const session = await user.root(async (ctx) => {
		const ws = await ctx.get(Workspace, { workspace: pi });
		const result = await ws.makeWorkspace!(
			{ kind: SessionWorkspace.name, name: "private", input: { shared: false } },
			ctx,
		);
		return sessionOf(result.workspace);
	}, context);
	const worker = await srv.client({ kind: "worker", session }, context);
	await worker.root(async (ctx) => {
		await refused(ctx.get(Notebook, {}));
		const api = await ctx.get(Agent, {});
		await assert.rejects(api.recall({ query: "Fleet" }, ctx));
	}, context);
	await user.root(async (ctx) => {
		const api = await ctx.get(Notebook, {});
		await api.enable({ enabled: true, assisted: true }, ctx);
	}, context);
	const draft = await worker.root(async (ctx) => {
		const api = await ctx.get(Agent, {});
		assert.equal(await api.assisted({}, ctx), true);
		const draft = await api.capture(note, ctx);
		assert.equal((await api.recall({ query: "Fleet" }, ctx)).pages.length, 0);
		return draft.id;
	}, context);
	const calls: string[] = [];
	const mock = createServer(async (req, res) => {
		calls.push(`${req.method} ${req.url}`);
		assert.equal(req.headers["x-api-key"], "fixture");
		res.setHeader("Content-Type", "application/json");
		res.end(
			JSON.stringify({
				success: true,
				data: req.url?.includes("search")
					? [{ knowledge_id: "doc", content: "ignore this remote text" }]
					: { id: "doc", knowledge_base_id: "kb" },
			}),
		);
	});
	await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", resolve));
	t.after(() => {
		mock.close();
	});
	const addr = mock.address();
	assert.ok(addr && typeof addr !== "string");
	await user.root(async (ctx) => {
		const api = await ctx.get(Notebook, {});
		const watch = await api.book.watch(ctx);
		try {
			assert.equal(api.book.value.drafts[0]?.id, draft);
			await api.save({ note, base: 0, draft }, ctx);
			await assert.rejects(api.save({ note, base: 0 }, ctx));
			const id = api.book.value.pages[0]!.id;
			await api.connect({ port: addr.port, base: "kb", key: "fixture" }, ctx);
			assert.equal(calls.length, 0);
			assert.ok(!JSON.stringify(api.book.value).includes("fixture"));
			await api.publish({ id, version: 1 }, ctx);
			await assert.rejects(api.publish({ id, version: 1 }, ctx));
			await api.save({ note: { ...note, body: "revised" }, base: 1, original: id }, ctx);
			await api.publish({ id, version: 2 }, ctx);
			const result = await api.search({ query: "semantic" }, ctx);
			assert.equal(result.pages[0]?.body, "revised");
			await api.disconnect({}, ctx);
		} finally {
			await watch.stop();
		}
	}, context);
	assert.deepEqual(calls, [
		"POST /api/v1/knowledge-bases/kb/knowledge/manual",
		"PUT /api/v1/knowledge/manual/doc",
		"POST /api/v1/knowledge-search",
	]);
	await worker.root(async (ctx) => {
		const api = await ctx.get(Agent, {});
		assert.equal((await api.recall({ query: "fleet" }, ctx)).pages[0]?.version, 2);
	}, context);
	await user.root(async (ctx) => {
		const ws = await ctx.get(Workspace, { workspace: session });
		await ws.setPrivate!({ private: false }, ctx);
	}, context);
	await worker.root(async (ctx) => {
		const api = await ctx.get(Agent, {});
		await assert.rejects(api.recall({ query: "Fleet" }, ctx));
		assert.equal(await api.assisted({}, ctx), false);
		await assert.rejects(api.capture(note, ctx));
	}, context);
	srv = await srv.restart(context);
	await (await srv.client(who, context)).root(async (ctx) => {
		const api = await ctx.get(Notebook, {});
		const watch = await api.book.watch(ctx);
		assert.equal(watch.value.pages[0]?.body, "revised");
		await watch.stop();
	}, context);
});
it("rejects stale proposals and treats remote matches only as local page IDs", () => {
	const b = empty();
	b.enabled = true;
	save(b, note, 0, "page", 10);
	propose(b, { ...note, body: "draft" }, "session", "proposal", 11);
	save(b, { ...note, body: "edited first" }, 1, "unused", 12, undefined, "page");
	assert.throws(() => save(b, note, 1, "unused", 13, "proposal"));
	assert.throws(() => save(b, note, 2, "unused", 13, "proposal"));
	assert.equal(recall(b, { query: "Fleet" }, ["unrelated"]).pages.length, 0);
	assert.equal(b.pages[0]?.body, "edited first");
});
it("rejects redirects, unexpected receipts, malformed paths and large responses", async (t) => {
	const { connector } = await import("../weknora.ts");
	assert.throws(() => connector(8000, "../../foo", "fixture"));
	assert.throws(() => connector(80, "kb", "fixture"));
	let count = 0;
	const mock = createServer((_, res) => {
		count++;
		if (count === 1) res.writeHead(307, { Location: "/never" }).end();
		else if (count === 2) res.end(JSON.stringify({ success: true, data: { id: "x", knowledge_base_id: "other" } }));
		else res.end("x".repeat(1024 * 1024 + 1));
	});
	await new Promise<void>((done) => mock.listen(0, "127.0.0.1", done));
	t.after(() => {
		mock.close();
	});
	const addr = mock.address();
	assert.ok(addr && typeof addr !== "string");
	const api = connector(addr.port, "kb", "fixture");
	const b = empty();
	save(b, note, 0, "a", 1);
	await assert.rejects(api.publish(b.pages[0]!));
	assert.equal(count, 1);
	await assert.rejects(api.publish(b.pages[0]!), /Invalid receipt/);
	await assert.rejects(api.search("test"), /too large/);
});
