import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type SessionId, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, person, refused, type TestServer, testServer } from "@earendil-works/pi-roam/v1/testing";
import { APP_LIST_PATH } from "../apps.ts";
import { ExecutorApps, ExecutorBridge } from "../contract.ts";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

let scratchDir: string;
let srv: TestServer;
let pi: WorkspaceId;
let mockBin: string;

const mockScript = (logPath: string, failPath: string, holdPath: string) => `#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync } from "node:fs";
const args = process.argv.slice(2);
const log = ${JSON.stringify(logPath)};
appendFileSync(log, JSON.stringify(args) + "\\n");
if (existsSync(${JSON.stringify(failPath)})) {
  console.error("Not authenticated");
  process.exit(1);
}
const sub = args[0];
const profile = args.includes("--profile") ? args[args.indexOf("--profile") + 1] : "";
if (existsSync(${JSON.stringify(holdPath)})) {
  const until = Number(readFileSync(${JSON.stringify(holdPath)}, "utf8").trim() || "0");
  if (until > Date.now()) {
    const wait = new Int32Array(new SharedArrayBuffer(4));
    Atomics.wait(wait, 0, 0, until - Date.now());
  }
}
if (sub === "call") {
  const apps = profile === "work"
    ? [{ slug: "memory", name: "Work Memory", activeVersion: "9.9.9", code: "secret code", owner: "secret-owner" }]
    : [
        { slug: "memory", name: "Memory", activeVersion: "1.0.0", code: "secret code", requirements: { secret: "x" } },
        { slug: "notion", name: "Notion", activeVersion: "0.9.0", repository: "private/repo" },
      ];
  console.log(JSON.stringify({
    status: "completed",
    execution: { ok: true, value: { path: "${APP_LIST_PATH}", ok: true, value: apps } },
  }));
  process.exit(0);
}
if (sub === "search") {
  console.log(JSON.stringify({ items: [{ path: "tools.memory.recall" }, { path: "tools.other.nope" }] }));
  process.exit(0);
}
if (sub === "skills") {
  console.log(JSON.stringify({ skills: [{ name: "memory-index", app: { slug: "memory" }, content: "secret skill content" }] }));
  process.exit(0);
}
console.log(JSON.stringify({ ok: true, args }));
`;

beforeEach(async () => {
	scratchDir = mkdtempSync(path.join(tmpdir(), "executor-apps-test-"));
	const logPath = path.join(scratchDir, "calls.log");
	mockBin = path.join(scratchDir, "mock-executor.mjs");
	writeFileSync(mockBin, mockScript(logPath, path.join(scratchDir, "fail"), path.join(scratchDir, "hold")), "utf8");
	chmodSync(mockBin, 0o755);
	srv = await testServer({ plugins: [REPO_ROOT] }, context);
	pi = await srv.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		try {
			return await things.pi({}, ctx);
		} finally {
			things.release();
		}
	}, context);
});

afterEach(async () => {
	await srv.close(context);
	rmSync(scratchDir, { recursive: true, force: true });
});

describe("executor apps server", () => {
	it("limits discovery, inspection, and cached state to the owner and isolates by profile", async () => {
		const alice = await owner(srv, context);
		const bob = await person(srv, { name: "Bob", in: [pi], role: "editor" }, context);
		const aliceClient = await srv.client(alice, context);
		const bobClient = await srv.client(bob, context);

		await aliceClient.root(async (ctx) => {
			const bridge = await ctx.get(ExecutorBridge, {});
			try {
				await bridge.setConfig({ binaryPath: mockBin }, ctx);
			} finally {
				bridge.release();
			}
		}, context);

		// Owner loads the inventory once and sees only safe metadata.
		await aliceClient.root(async (ctx) => {
			const apps = await ctx.get(ExecutorApps, {});
			try {
				const initial = apps.apps.value;
				assert.deepEqual(initial, []);
				const refreshed = await apps.refresh({}, ctx);
				assert.equal(refreshed.apps.length, 2);
				assert.deepEqual(
					refreshed.apps.map((a) => a.slug),
					["memory", "notion"],
				);
				assert.doesNotMatch(JSON.stringify(refreshed), /secret code|secret-owner|private\/repo/);
				assert.equal(apps.apps.value.length, 2);
				assert.equal(apps.loadedAt.value > 0, true);
				assert.equal(apps.expiresAt.value > apps.loadedAt.value, true);
			} finally {
				apps.release();
			}
		}, context);

		// Inspection is discovery-only and filtered to that app.
		await aliceClient.root(async (ctx) => {
			const apps = await ctx.get(ExecutorApps, {});
			try {
				const inspected = await apps.inspect({ slug: "memory" }, ctx);
				assert.deepEqual(inspected.tools, ["tools.memory.recall"]);
				assert.deepEqual(inspected.skills, ["memory-index"]);
				assert.doesNotMatch(JSON.stringify(inspected), /secret skill content/);
				const missing = await apps.inspect({ slug: "unknown" }, ctx);
				assert.deepEqual(missing.tools, []);
				assert.match(missing.notice, /unavailable/);
				const invalid = await apps.inspect({ slug: "../bad" }, ctx);
				assert.equal(invalid.slug, "");
				// Clearing drops the cached state.
				await apps.clear({}, ctx);
				assert.deepEqual(apps.apps.value, []);
				assert.equal(apps.loadedAt.value, 0);
			} finally {
				apps.release();
			}
		}, context);

		// Non-owner Bob is refused admission to app discovery entirely.
		await bobClient.root(async (ctx) => {
			await refused(ctx.get(ExecutorApps, {}));
		}, context);

		// Profile switching scopes cached inventories (work profile sees the same slug with its own metadata).
		await aliceClient.root(async (ctx) => {
			const bridge = await ctx.get(ExecutorBridge, {});
			try {
				await bridge.setConfig({ binaryPath: mockBin, profile: "work" }, ctx);
			} finally {
				bridge.release();
			}
		}, context);
		await aliceClient.root(async (ctx) => {
			const apps = await ctx.get(ExecutorApps, {});
			try {
				assert.deepEqual(apps.apps.value, []);
				const refreshed = await apps.refresh({}, ctx);
				assert.deepEqual(refreshed.apps, [{ slug: "memory", name: "Work Memory", version: "9.9.9" }]);
			} finally {
				apps.release();
			}
		}, context);
	});

	it("never duplicates login work and only issues fixed read-only discovery commands", async () => {
		const alice = await owner(srv, context);
		const aliceClient = await srv.client(alice, context);
		await aliceClient.root(async (ctx) => {
			const bridge = await ctx.get(ExecutorBridge, {});
			try {
				await bridge.setConfig({ binaryPath: mockBin }, ctx);
			} finally {
				bridge.release();
			}
		}, context);
		await aliceClient.root(async (ctx) => {
			const apps = await ctx.get(ExecutorApps, {});
			try {
				await Promise.all([apps.refresh({}, ctx), apps.refresh({}, ctx)]);
				await Promise.all([apps.inspect({ slug: "memory" }, ctx), apps.inspect({ slug: "memory" }, ctx)]);
			} finally {
				apps.release();
			}
		}, context);
		const calls = readFileSync(path.join(scratchDir, "calls.log"), "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as string[]);
		const listCalls = calls.filter((args) => args[0] === "call");
		assert.equal(listCalls.length, 1);
		assert.deepEqual(listCalls[0], ["call", "--host", "https://api.executor.sh", APP_LIST_PATH, "--input-file", "-"]);
		const searchCalls = calls.filter((args) => args[0] === "search");
		assert.equal(searchCalls.length, 1);
		const skillCalls = calls.filter((args) => args[0] === "skills");
		assert.equal(skillCalls.length, 1);
		assert.deepEqual(skillCalls[0], ["skills", "--host", "https://api.executor.sh"]);
		assert.equal(
			calls.every((args) => ["call", "search", "skills"].includes(args[0] ?? "")),
			true,
		);
	});

	it("drops cached inventory after a failed refresh and exposes no raw error detail", async () => {
		const alice = await owner(srv, context);
		const aliceClient = await srv.client(alice, context);
		await aliceClient.root(async (ctx) => {
			const bridge = await ctx.get(ExecutorBridge, {});
			try {
				await bridge.setConfig({ binaryPath: mockBin }, ctx);
			} finally {
				bridge.release();
			}
		}, context);
		await aliceClient.root(async (ctx) => {
			const apps = await ctx.get(ExecutorApps, {});
			try {
				assert.equal((await apps.refresh({}, ctx)).apps.length, 2);
				writeFileSync(path.join(scratchDir, "fail"), "1", "utf8");
				const failed = await apps.refresh({}, ctx);
				assert.deepEqual(failed.apps, []);
				assert.equal(failed.loadedAt, 0);
				assert.equal(failed.expiresAt, 0);
				assert.match(failed.notice, /unavailable/);
				assert.doesNotMatch(JSON.stringify(failed), /Not authenticated/);
				const log = path.join(scratchDir, "calls.log");
				const prior = readFileSync(log, "utf8");
				assert.match((await apps.refresh({ lazy: true }, ctx)).notice, /manually/);
				assert.equal(readFileSync(log, "utf8"), prior);
				// Stale cache is gone immediately after the failed refresh.
				assert.deepEqual(apps.apps.value, []);
				assert.equal(apps.loadedAt.value, 0);
			} finally {
				apps.release();
			}
		}, context);
	});

	it("clearing during refresh invalidates the pending refresh and drops its stale result", async () => {
		const alice = await owner(srv, context);
		const aliceClient = await srv.client(alice, context);
		await aliceClient.root(async (ctx) => {
			const bridge = await ctx.get(ExecutorBridge, {});
			try {
				await bridge.setConfig({ binaryPath: mockBin }, ctx);
			} finally {
				bridge.release();
			}
		}, context);

		const hold = path.join(scratchDir, "hold");
		writeFileSync(hold, String(Date.now() + 900), "utf8");
		await aliceClient.root(async (ctx) => {
			const apps = await ctx.get(ExecutorApps, {});
			try {
				const pending = apps.refresh({}, ctx);
				// Clear arrives while the refresh CLI call is still held by the mock.
				await new Promise((resolve) => setTimeout(resolve, 150));
				await apps.clear({}, ctx);
				const result = await pending;
				assert.deepEqual(result.apps, []);
				assert.equal(result.loadedAt, 0);
				assert.equal(result.expiresAt, 0);
				assert.match(result.notice, /changed|again/);
				// The stale inventory must never be resurrected into cache after the clear.
				await new Promise((resolve) => setTimeout(resolve, 100));
				assert.deepEqual(apps.apps.value, []);
				assert.equal(apps.loadedAt.value, 0);
			} finally {
				apps.release();
			}
		}, context);
	});

	it("drops stale inspection results after a refresh, profile switch, or clear even for the same slug", async () => {
		const alice = await owner(srv, context);
		const aliceClient = await srv.client(alice, context);
		const setBinary = async (profile = "") => {
			await aliceClient.root(async (ctx) => {
				const bridge = await ctx.get(ExecutorBridge, {});
				try {
					await bridge.setConfig({ binaryPath: mockBin, profile }, ctx);
				} finally {
					bridge.release();
				}
			}, context);
		};
		const load = async () => {
			await aliceClient.root(async (ctx) => {
				const apps = await ctx.get(ExecutorApps, {});
				try {
					assert.equal((await apps.refresh({}, ctx)).apps.length, 2);
				} finally {
					apps.release();
				}
			}, context);
		};
		const hold = path.join(scratchDir, "hold");

		// 1) Refresh while inspection is in flight; the same slug remains cached but results are stale.
		await setBinary();
		await load();
		writeFileSync(hold, String(Date.now() + 900), "utf8");
		await aliceClient.root(async (ctx) => {
			const apps = await ctx.get(ExecutorApps, {});
			try {
				const pendingInspect = apps.inspect({ slug: "memory" }, ctx);
				await new Promise((resolve) => setTimeout(resolve, 150));
				await apps.refresh({}, ctx);
				const inspected = await pendingInspect;
				assert.deepEqual(inspected.tools, []);
				assert.deepEqual(inspected.skills, []);
				assert.match(inspected.notice, /changed|again/);
			} finally {
				apps.release();
			}
		}, context);

		// 2) Profile switch while inspection is in flight.
		rmSync(hold, { force: true });
		await setBinary();
		await load();
		writeFileSync(hold, String(Date.now() + 900), "utf8");
		await aliceClient.root(async (ctx) => {
			const apps = await ctx.get(ExecutorApps, {});
			try {
				const pendingInspect = apps.inspect({ slug: "memory" }, ctx);
				await new Promise((resolve) => setTimeout(resolve, 150));
				const bridge = await ctx.get(ExecutorBridge, {});
				try {
					await bridge.setConfig({ binaryPath: mockBin, profile: "work" }, ctx);
				} finally {
					bridge.release();
				}
				const inspected = await pendingInspect;
				assert.deepEqual(inspected.tools, []);
				assert.match(inspected.notice, /changed|again/);
			} finally {
				apps.release();
			}
		}, context);

		// 3) Clear while inspection is in flight.
		rmSync(hold, { force: true });
		await setBinary();
		await load();
		writeFileSync(hold, String(Date.now() + 900), "utf8");
		await aliceClient.root(async (ctx) => {
			const apps = await ctx.get(ExecutorApps, {});
			try {
				const pendingInspect = apps.inspect({ slug: "memory" }, ctx);
				await new Promise((resolve) => setTimeout(resolve, 150));
				await apps.clear({}, ctx);
				const inspected = await pendingInspect;
				assert.deepEqual(inspected.tools, []);
				assert.match(inspected.notice, /changed|again/);
			} finally {
				apps.release();
			}
		}, context);
	});

	it("rejects shared or non-exclusive owner session workers from cached discovery state", async () => {
		const alice = await owner(srv, context);
		const aliceClient = await srv.client(alice, context);
		await aliceClient.root(async (ctx) => {
			const bridge = await ctx.get(ExecutorBridge, {});
			try {
				await bridge.setConfig({ binaryPath: mockBin }, ctx);
			} finally {
				bridge.release();
			}
		}, context);
		// Create a session workspace shared with Bob (non-exclusive).
		const sessionId = await aliceClient.root(async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			try {
				const made = await ws.makeWorkspace!({ kind: SessionWorkspace.name, name: "Shared", input: {} }, ctx);
				return made.workspace;
			} finally {
				ws.release();
			}
		}, context);
		const workerClient = await srv.client({ kind: "worker", session: sessionId as SessionId }, context);
		await workerClient.root(async (ctx) => {
			// Workers are not admitted to ExecutorApps inventory discovery.
			await refused(ctx.get(ExecutorApps, {}));
		}, context);
	});
});
