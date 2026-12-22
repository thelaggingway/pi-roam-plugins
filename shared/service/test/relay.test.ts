// The relay on a real Pi against stand-in services over HTTP: the key reaches the service's address alone, events pass
// as they come, a followed read streams its changes, a drop ends upstream too, and only the owner gets any of it.
import assert from "node:assert/strict";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	owner as machineOwner,
	type PagePerson,
	person,
	type TestServer,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { ampNames } from "../../../amp/contract.ts";
import { capyNames } from "../../../capy/contract.ts";

const KEY = "capy-secret-key";
let service: Server;
let base: string;
let t: TestServer;
let owner: PagePerson;
let ann: PagePerson;
const auths: (string | undefined)[] = [];
let open: ServerResponse | undefined;
let closed = 0;
let messages: { messageID: string }[] = [{ messageID: "m1" }];

before(async () => {
	service = createServer((request, response) => {
		auths.push(request.headers.authorization);
		const path = (request.url ?? "").split("?")[0];
		if (request.headers.authorization !== `Bearer ${KEY}`) {
			response.writeHead(401, { "content-type": "application/json" });
			return response.end(JSON.stringify({ message: "bad key" }));
		}
		if (path === "/api/threads/t1/stream") {
			response.writeHead(200, { "content-type": "text/event-stream", "x-upstream-secret": "stays" });
			response.write(
				`event: status\ndata: ${JSON.stringify({ after: request.headers["last-event-id"] ?? null })}\n\n`,
			);
			open = response;
			return response.on("close", () => {
				closed += 1;
			});
		}
		if (path === "/api/threads/t1/messages") {
			const url = new URL(request.url ?? "/", "http://127.0.0.1");
			const cursor = url.searchParams.get("cursor");
			response.writeHead(200, { "content-type": "application/json", etag: '"p1"' });
			if (cursor === "c2") return response.end(JSON.stringify({ messages: messages.slice(1) }));
			const body = messages.length > 1 ? { messages: messages.slice(0, 1), nextCursor: "c2" } : { messages };
			return response.end(JSON.stringify(body));
		}
		if (path === "/api/folders") {
			response.writeHead(302, { location: "http://127.0.0.1:1/elsewhere" });
			return response.end();
		}
		response.writeHead(200, { "content-type": "application/json" });
		response.end(JSON.stringify({ items: [] }));
	});
	await new Promise<void>((done) => service.listen(0, "127.0.0.1", done));
	base = `http://127.0.0.1:${(service.address() as AddressInfo).port}/api`;
	t = await testServer({ plugins: [fileURLToPath(new URL("../../../", import.meta.url))] }, context);
	owner = await machineOwner(t, context);
	ann = await person(t, { name: "Ann" }, context);
});

after(async () => {
	await t?.close(context);
	service.closeAllConnections();
	await new Promise((done) => service.close(done));
});

const get = (path: string, as: PagePerson | undefined, headers: Record<string, string> = {}, signal?: AbortSignal) =>
	fetch(`http://127.0.0.1:${t.port}/x/yash.${path}`, {
		headers: { ...headers, ...(as === undefined ? {} : { authorization: `Bearer ${t.token(as)}` }) },
		...(signal === undefined ? {} : { signal }),
	});

it("connects with a key, reads with it, and answers no key back", async () => {
	await (await t.client(owner, context)).root(async (ctx) => {
		const capy = await ctx.get(capyNames.Service, {});
		await assert.rejects(capy.connect({ base: "http://example.com", key: KEY }, ctx), "https only");
		await capy.connect({ base, key: KEY }, ctx);
		assert.deepEqual(await capy.read({ path: ["threads"] }, ctx), { items: [] });
		assert.equal(auths.at(-1), `Bearer ${KEY}`);
		await assert.rejects(capy.read({ path: ["users"] }, ctx), "a path not listed");
		await assert.rejects(capy.read({ path: ["folders", "..", "threads"] }, ctx));
		await assert.rejects(capy.read({ path: ["folders"] }, ctx), "a redirect isn't followed");
		// Another host would get the old key.
		await assert.rejects(capy.connect({ base: "https://evil.example" }, ctx));
		await (await ctx.get(ampNames.Service, {})).connect({ base, key: KEY }, ctx);
		assert.ok(!JSON.stringify(capy.connection.value).includes(KEY));
	}, context);
});

it("relays events as they come, resumes, and ends upstream with the reader", async () => {
	const cut = new AbortController();
	const response = await get("capy/stream/threads/t1/stream", owner, { "last-event-id": "e41" }, cut.signal);
	assert.equal(response.status, 200);
	assert.match(response.headers.get("content-type") ?? "", /^text\/event-stream/);
	assert.equal(response.headers.get("x-upstream-secret"), null);
	const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
	assert.match((await reader.read()).value ?? "", /"after":"e41"/);
	open!.write("event: assistant\ndata: {}\n\n");
	assert.match((await reader.read()).value ?? "", /event: assistant/);
	cut.abort();
	for (let tries = 0; closed === 0 && tries < 100; tries++) await new Promise((done) => setTimeout(done, 20));
	assert.equal(closed, 1, "the service's stream ended too");
});

it("streams a followed read's changes, each once", async () => {
	const cut = new AbortController();
	const reader = (await get("amp/stream/threads/t1/messages", owner, {}, cut.signal))
		.body!.pipeThrough(new TextDecoderStream())
		.getReader();
	let said = "";
	const until = async (words: string) => {
		while (!said.includes(words)) said += (await reader.read()).value ?? "";
	};
	await until("m1");
	messages = [...messages, { messageID: "m2" }];
	await until("m2");
	assert.equal(said.match(/event: changed/g)?.length, 2);
	cut.abort();
	await reader.cancel().catch(() => {});
});

it("is the owner's alone, for listed paths", async () => {
	assert.equal((await get("capy/stream/threads/t1/stream", undefined)).status, 401);
	assert.equal((await get("capy/stream/threads/t1/stream", ann)).status, 403);
	assert.equal((await get("capy/stream/usage", owner)).status, 404);
});
