import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

it("persists only the origin and uses a named vault key only for the approved invocation", async () => {
	const dir = await mkdtemp(join(tmpdir(), "roam-profile-"));
	const cli = fileURLToPath(new URL("../clients/piroam-api.mjs", import.meta.url));
	const run = (args: string[], env: Record<string, string> = {}) =>
		promisify(execFile)(process.execPath, [cli, ...args], { env: { XDG_CONFIG_HOME: dir, ...env } });
	const vault = { ROAM_SECRET_PIROAM_API_KEY: "test-only" };
	let calls = 0;
	const server = createServer((req, res) => {
		calls++;
		assert.equal(req.headers.authorization, "Bearer test-only");
		assert.equal(req.url, "/x/roam-api/v1/capabilities");
		res.writeHead(200, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ ok: true, data: { scopes: ["threads:read"] } }));
	});
	try {
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const address = server.address();
		assert.ok(address && typeof address !== "string");
		const url = `http://127.0.0.1:${address.port}`;
		await assert.rejects(run(["config", "url"]), /missing_url/);
		await run(["config", "set-url", url]);
		for (const bad of [
			"http://example.org",
			"https://example.org/path",
			"https://someone@example.org",
			"https://example.org/?key=1",
		])
			await assert.rejects(run(["config", "set-url", bad]));
		assert.equal((await run(["config", "url"])).stdout.trim(), url);
		await assert.rejects(run(["capabilities"], { ROAM_SECRET: "other" }), /missing_api_key/);
		await assert.rejects(run(["capabilities", "--url", url], vault), /ambiguous_profile/);
		const result = await run(["capabilities"], vault);
		assert.match(result.stdout, /threads:read/);
		assert.doesNotMatch(result.stdout + result.stderr, /test-only/);
		assert.equal(calls, 1);
		assert.deepEqual(await readdir(join(dir, "roam")), ["origin"]);
		assert.equal(await readFile(join(dir, "roam", "origin"), "utf8"), `${url}\n`);
	} finally {
		server.close();
		await rm(dir, { recursive: true, force: true });
	}
});
