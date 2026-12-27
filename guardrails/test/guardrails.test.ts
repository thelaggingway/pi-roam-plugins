import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type SessionId, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, refused, type TestServer, testServer } from "@earendil-works/pi-roam/v1/testing";
import { GuardrailsHub, SessionGuardrails } from "../contract.ts";
import { BUILTIN_PRESETS, evaluateGuardrails } from "../rules.ts";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

describe("guardrails rule evaluation", () => {
	it("evaluates safe-git and vm-workspace-only rules accurately", () => {
		const safeGit = BUILTIN_PRESETS.find((p) => p.id === "safe-git")!;
		const forcePush = evaluateGuardrails(safeGit.rules, {
			name: "bash",
			arguments: { command: "git push --force origin main" },
		});
		assert.equal(forcePush.matched, true);
		if (forcePush.matched) assert.equal(forcePush.rule.effect, "deny");

		const normalPush = evaluateGuardrails(safeGit.rules, {
			name: "bash",
			arguments: { command: "git push origin feat/x" },
		});
		assert.equal(normalPush.matched, true);
		if (normalPush.matched) assert.equal(normalPush.rule.effect, "ask");

		const vmOnly = BUILTIN_PRESETS.find((p) => p.id === "vm-workspace-only")!;
		const escapeWrite = evaluateGuardrails(
			vmOnly.rules,
			{ name: "write", arguments: { path: "/etc/passwd" } },
			"/workspace/repo",
		);
		assert.equal(escapeWrite.matched, true);
		if (escapeWrite.matched) assert.equal(escapeWrite.rule.effect, "deny");

		const insideWrite = evaluateGuardrails(
			vmOnly.rules,
			{ name: "write", arguments: { path: "src/index.ts" } },
			"/workspace/repo",
		);
		assert.equal(insideWrite.matched, false);

		// Path traversal with `..` must NOT bypass `pathPrefix: "/workspace/"`
		const traversalWrite = evaluateGuardrails(
			vmOnly.rules,
			{ name: "write", arguments: { path: "/workspace/../../etc/passwd" } },
			"/workspace/repo",
		);
		assert.equal(traversalWrite.matched, true);
		if (traversalWrite.matched) assert.equal(traversalWrite.rule.effect, "deny");

		// `apply_patch` file headers must be inspected for path escapes
		const patchEscape = evaluateGuardrails(
			vmOnly.rules,
			{
				name: "apply_patch",
				arguments: { input: "*** Begin Patch\n*** Update File: /etc/hosts\n@@\n+127.0.0.1 evil\n*** End Patch" },
			},
			"/workspace/repo",
		);
		assert.equal(patchEscape.matched, true);
		if (patchEscape.matched) assert.equal(patchEscape.rule.effect, "deny");
	});
});

describe("guardrails server policy locking", () => {
	let srv: TestServer;
	let pi: WorkspaceId;

	beforeEach(async () => {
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
	});

	it("defaults OFF per thread, lets parent lock child policy, and blocks child from weakening its own locked policy", async () => {
		const alice = await owner(srv, context);
		const aliceClient = await srv.client(alice, context);

		const makePrivateSession = async (name: string): Promise<SessionId> => {
			const sid = (await aliceClient.root(async (ctx) => {
				const ws = await ctx.get(Workspace, { workspace: pi });
				try {
					return (await ws.makeWorkspace!({ kind: SessionWorkspace.name, name, input: {} }, ctx)).workspace;
				} finally {
					ws.release();
				}
			}, context)) as SessionId;
			await aliceClient.root(async (ctx) => {
				const ws = await ctx.get(Workspace, { workspace: sid });
				try {
					await ws.setPrivate!({ private: true }, ctx);
				} finally {
					ws.release();
				}
			}, context);
			return sid;
		};

		const parentSession = await makePrivateSession("Parent");
		const childSession = await makePrivateSession("Child VM");

		// Child starts OFF by default.
		await aliceClient.root(async (ctx) => {
			const sg = await ctx.get(SessionGuardrails, { session: childSession });
			try {
				assert.equal(sg.policy.value.enabled, false);
				assert.equal(sg.effectiveRules.value.length, 0);
			} finally {
				sg.release();
			}
		}, context);

		// Parent worker enforces & locks `vm-workspace-only` on child session.
		const parentWorker = await srv.client({ kind: "worker", session: parentSession }, context);
		await parentWorker.root(async (ctx) => {
			const hub = await ctx.get(GuardrailsHub, {});
			try {
				const applied = await hub.setPolicy(
					{ session: childSession, enabled: true, presetId: "vm-workspace-only" },
					ctx,
				);
				assert.equal(applied.enabled, true);
				assert.equal(applied.locked, true);
				assert.equal(applied.presetId, "vm-workspace-only");
			} finally {
				hub.release();
			}
		}, context);

		// Child worker CANNOT weaken or disable its own locked policy!
		const childWorker = await srv.client({ kind: "worker", session: childSession }, context);
		await childWorker.root(async (ctx) => {
			const hub = await ctx.get(GuardrailsHub, {});
			try {
				await refused(hub.setPolicy({ session: childSession, enabled: false, locked: false }, ctx));
			} finally {
				hub.release();
			}
		}, context);

		// A DIFFERENT sibling worker also CANNOT unlock or weaken the locked policy!
		const siblingSession = await makePrivateSession("Sibling");
		const siblingWorker = await srv.client({ kind: "worker", session: siblingSession }, context);
		await siblingWorker.root(async (ctx) => {
			const hub = await ctx.get(GuardrailsHub, {});
			try {
				await refused(hub.setPolicy({ session: childSession, enabled: false, locked: false }, ctx));
			} finally {
				hub.release();
			}
		}, context);

		// Owner CAN always unlock/disable from UI.
		await aliceClient.root(async (ctx) => {
			const sg = await ctx.get(SessionGuardrails, { session: childSession });
			try {
				const cleared = await sg.setPolicy({ enabled: false, locked: false }, ctx);
				assert.equal(cleared.enabled, false);
				assert.equal(cleared.locked, false);
			} finally {
				sg.release();
			}
		}, context);
	});
});
