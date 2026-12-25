import assert from "node:assert/strict";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { setupLite } from "../lite.ts";

it("requires a private Lite socket and returns only a connector binding", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "knowledge-"));
	const socket = join(dir, "bind.sock");
	let calls = 0;
	const server = createServer((peer) => {
		calls++;
		peer.once("data", (data) => {
			assert.equal(data.toString().trim(), "sk-bf-fixture");
			peer.end(JSON.stringify({ base: "kb", key: "scope" }));
		});
	});
	t.after(async () => {
		server.close();
		await rm(dir, { recursive: true, force: true });
	});
	await new Promise<void>((resolve) => server.listen(socket, resolve));
	const bytes = Buffer.from("sk-bf-fixture");
	await chmod(socket, 0o660);
	await assert.rejects(setupLite(bytes, dir));
	await chmod(socket, 0o600);
	await assert.rejects(setupLite(Buffer.from("wrong"), dir));
	assert.equal(calls, 0);
	assert.deepEqual(await setupLite(bytes, dir), { base: "kb", key: "scope" });
	assert.equal(calls, 1);
});
