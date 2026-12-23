import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, person, refused, type TestServer, testServer } from "@earendil-works/pi-roam/v1/testing";
import { ExecutorBridge } from "../contract.ts";
import { parseExecutorLoginOutput } from "../server.ts";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

let scratchDir: string;
let srv: TestServer;
let pi: WorkspaceId;

beforeEach(async () => {
	scratchDir = mkdtempSync(path.join(tmpdir(), "executor-test-"));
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

describe("executor plugin", () => {
	it("parses verification URL and device code from login output", () => {
		const parsed = parseExecutorLoginOutput(
			"Open https://api.executor.sh/device/verify?code=ABCD-1234 and enter code: ABCD-1234\n",
		);
		assert.equal(parsed.url, "https://api.executor.sh/device/verify?code=ABCD-1234");
		assert.equal(parsed.code, "ABCD-1234");
	});

	it("proxies allowlisted subcommands for owner & exclusive worker, blocks disallowed flags and non-owners", async () => {
		const mockBin = path.join(scratchDir, "mock-executor.mjs");
		writeFileSync(
			mockBin,
			`#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("2.0.0-test"); process.exit(0); }
if (args[0] === "whoami") { console.log(JSON.stringify({ host: "https://api.executor.sh", organization: "WyrdWerk", apps: ["guide", "memory"] })); process.exit(0); }
console.log(JSON.stringify({ ok: true, args }));
`,
			"utf8",
		);
		chmodSync(mockBin, 0o755);

		const alice = await owner(srv, context);
		const bob = await person(srv, { name: "Bob", in: [pi], role: "editor" }, context);

		const aliceClient = await srv.client(alice, context);
		await aliceClient.root(async (ctx) => {
			const bridge = await ctx.get(ExecutorBridge, {});
			try {
				await bridge.setConfig({ binaryPath: mockBin }, ctx);
				const status = await bridge.status({}, ctx);
				assert.equal(status.installed, true);
				assert.equal(status.authenticated, true);
				assert.equal(status.organization, "WyrdWerk");

				const res = await bridge.runCli({ subcommand: "skills", args: ["--app", "boot", "--name", "boot"] }, ctx);
				assert.equal(res.exitCode, 0);
				const parsed = JSON.parse(res.stdout) as { args: string[] };
				assert.equal(parsed.args[0], "skills");
				assert.ok(parsed.args.includes("--host"));

				await assert.rejects(() => bridge.runCli({ subcommand: "login", args: [] }, ctx), /not allowed/);
				await assert.rejects(
					() => bridge.runCli({ subcommand: "skills", args: ["--host", "https://evil.example"] }, ctx),
					/controlled by server/,
				);
			} finally {
				bridge.release();
			}
		}, context);

		// Non-owner Bob cannot read status, change config, or invoke runCli.
		const bobClient = await srv.client(bob, context);
		await bobClient.root(async (ctx) => {
			const bridge = await ctx.get(ExecutorBridge, {});
			try {
				await refused(bridge.status({}, ctx));
				await refused(bridge.setConfig({ host: "https://evil.example" }, ctx));
				await refused(bridge.runCli({ subcommand: "whoami", args: [] }, ctx));
			} finally {
				bridge.release();
			}
		}, context);

		// Exclusive owner session worker IS allowed to call runCli.
		const sessionId = await aliceClient.root(async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			try {
				const made = await ws.makeWorkspace!({ kind: SessionWorkspace.name, name: "Exec test", input: {} }, ctx);
				return made.workspace;
			} finally {
				ws.release();
			}
		}, context);
		await aliceClient.root(async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: sessionId });
			try {
				await ws.setPrivate!({ private: true }, ctx);
			} finally {
				ws.release();
			}
		}, context);

		const workerClient = await srv.client(
			{ kind: "worker", session: sessionId as import("@earendil-works/pi-roam/v1").SessionId },
			context,
		);
		await workerClient.root(async (ctx) => {
			const bridge = await ctx.get(ExecutorBridge, {});
			try {
				const res = await bridge.runCli({ subcommand: "whoami", args: [] }, ctx);
				assert.equal(res.exitCode, 0);
				assert.match(res.stdout, /WyrdWerk/);
			} finally {
				bridge.release();
			}
		}, context);
	});
});
