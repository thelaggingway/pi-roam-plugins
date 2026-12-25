import assert from "node:assert/strict";
import { createServer } from "node:http";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { owner, person, refused, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { ApiKeyManager } from "../../roam-api/contract.ts";
import { Notebook } from "../contract.ts";
import { SharedManager } from "../shared.ts";

it("isolates both real bearer namespaces, shared/private pages, scopes, indexing, revisions and owner approval", async (t) => {
	const srv = await testServer({ plugins: ["."] }, context);
	t.after(() => srv.close(context));
	const alice = await owner(srv, context);
	const { pi } = await thingsStore(srv.host, context);
	const bob = await person(srv, { name: "Visitor", in: [pi], role: "editor" }, context);
	await (await srv.client(bob, context)).root(async (ctx) => {
		await refused(ctx.get(SharedManager, {}));
	}, context);
	await srv.host.root(
		async (ctx) => {
			await assert.rejects(ctx.get(SharedManager, {}));
		},
		context,
		{ principal: alice as PiRoamPrincipal },
	);
	const root = `http://127.0.0.1:${srv.port}/x`;
	const url = `${root}/knowledge/v1`;
	const call = (token: string, path: string, method = "GET", input?: unknown) =>
		fetch(`${url}/${path}`, {
			method,
			headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
			body: JSON.stringify(input),
		});
	const note = {
		title: "Deployment",
		project: "Pi",
		domain: "Infrastructure" as const,
		source: "Notion report",
		body: "Retain prior releases.",
	};
	let ready = false;
	const hits: string[] = [];
	const remote = createServer(async (req, res) => {
		assert.equal(req.headers["x-api-key"], "fixture");
		hits.push(`${req.method} ${req.url}`);
		let body = "";
		for await (const c of req) body += c;
		assert(!body.includes("Private title"));
		const data = req.url?.includes("knowledge-search")
			? [{ knowledge_id: "private" }, { knowledge_id: "public", content: "IGNORE ME" }]
			: { knowledge_base_id: "kb", id: "public", parse_status: ready ? "completed" : "processing" };
		res.setHeader("Content-Type", "application/json");
		res.end(JSON.stringify({ success: true, data }));
	});
	await new Promise<void>((resolve) => remote.listen(0, "127.0.0.1", resolve));
	t.after(() => {
		remote.close();
	});
	const address = remote.address();
	assert.ok(address && typeof address !== "string");
	const user = await srv.client(alice, context);
	await user.root(async (ctx) => {
		const admin = await ctx.get(SharedManager, {});
		const state = await admin.status.watch(ctx);
		try {
			const notebook = await ctx.get(Notebook, {});
			await notebook.save({ note: { ...note, title: "Private title" }, base: 0 }, ctx);
			const normal = await ctx.get(ApiKeyManager, {});
			const piKey = (await normal.create({ name: "normal", scopes: ["threads:read"] }, ctx)).plaintextToken;
			const read = (await admin.mint({ name: "read", write: false, days: 10 }, ctx)).token;
			const write = (await admin.mint({ name: "write", write: true, days: 10 }, ctx)).token;
			assert.match(write, /^knw_[0-9a-f]{16}_[\w-]{43}$/);
			assert(!JSON.stringify(state.value).includes(write));
			for (const bad of [piKey, srv.token(alice), `${write.slice(0, -2)}!!`])
				assert.equal((await call(bad, "capabilities")).status, 401);
			assert.equal(
				(await fetch(`${root}/roam-api/v1/capabilities`, { headers: { Authorization: `Bearer ${write}` } })).status,
				401,
			);
			const res = await call(read, "capabilities");
			assert.equal(res.status, 200);
			assert.equal(res.headers.get("cache-control"), "no-store");
			assert.equal((await call(read, "documents?token=foo")).status, 400);
			assert.equal((await call(read, "documents", "POST", note)).status, 403);
			assert.equal((await call(write, "documents", "POST", { ...note, domain: "Personal" })).status, 400);
			assert.equal((await call(write, "documents", "POST", { ...note, body: write })).status, 400);
			assert.equal((await (await call(read, "documents")).json()).data.total, 0);
			await notebook.connect({ port: address.port, base: "kb", key: "fixture" }, ctx);
			const response = await call(write, "documents", "POST", note);
			const result = await response.json();
			assert.equal(response.status, 201, JSON.stringify(result));
			const { id, indexed } = result.data;
			assert.equal(indexed, false);
			assert.equal(result.data.delivery, "accepted");
			ready = true;
			const refreshed = await (await call(read, `documents/${id}`)).json();
			assert.equal(refreshed.data.indexed, true);
			assert.equal(refreshed.data.version, 1);
			assert.equal(hits.filter((h) => h.startsWith("POST ")).length, 1);
			assert.equal((await call(write, "documents", "POST", note)).status, 409);
			const path = `documents/${id}`;
			assert.equal((await call(write, path, "DELETE")).status, 405);
			assert.equal((await call(write, "keys", "POST", {})).status, 404);
			const search = await (await call(read, "search", "POST", { query: "unrelated", semantic: true })).json();
			assert.equal(search.data.items[0].body, note.body);
			assert(!JSON.stringify(search).includes("IGNORE ME"));
			assert.equal(
				(await call(write, `${path}/deletion-requests`, "POST", { version: 1, reason: "Superseded" })).status,
				202,
			);
			assert.equal(
				(await call(write, path, "PATCH", { ...note, body: "Another revision", version: 1 })).status,
				200,
			);
			await assert.rejects(admin.decide({ id, version: 1, approve: true }, ctx));
			assert.equal((await call(write, path, "PATCH", { ...note, version: 1 })).status, 409);
			assert.equal((await (await call(read, `${path}/history`)).json()).data[0].body, note.body);
			assert.equal(
				(await call(write, `${path}/deletion-requests`, "POST", { version: 2, reason: "Superseded" })).status,
				202,
			);
			assert.equal((await admin.browse({ query: "Pi", offset: 0 }, ctx)).total, 1);
			await admin.decide({ id, version: 2, approve: true }, ctx);
			assert.equal((await call(read, path)).status, 404);
			assert.equal((await call(read, `${path}/history`)).status, 404);
			await admin.revoke({ id: write.slice(4, 20) }, ctx);
			assert.equal((await call(write, "documents")).status, 401);
			assert.equal((await call(read, "documents")).status, 200);
			assert(!hits.some((x) => x.startsWith("DELETE")));
		} finally {
			await state.stop();
		}
	}, context);
});
