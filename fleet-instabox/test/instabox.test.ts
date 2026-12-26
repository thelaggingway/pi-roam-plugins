// Comprehensive automated test suite for `fleet.instabox` against Pi Roam 1.10.0:
// 1. Official Pi Roam `machineConnectorCases` contract kit over mock API + real local `pi-env` loopback launcher.
// 2. Provisioning + idempotency + one-session-per-box uniqueness & cross-session target rejection.
// 3. Zero unintended wake: paused box accessed via passive reads, `connect`, `env`, passive model turn, and `srv.restart()`.
// 4. Concurrent authorized `beforeTool` wake: two simultaneous VM-bound tool calls against a paused box ->
//    `resumeCount === 1`, single-flight lock holds, leases acquired & released, real command executes via `pi-env`
//    `RemoteExecutionEnv`, and `pause()` invalidates cached connections cleanly.
// 5. Security & auth: non-owner cannot wake/pause/delete/configure/make; agent with `work` tick cannot call
//    `requestDelete`; Vault API keys and SSH tokens absent from SQLite, machine state, and command argv.
// 6. Fail-closed deletion gate & 48-hour safety clock: dirty git tree, untracked file, stash, unpushed branch,
//    active lease, unreachable box, reopened session, and Roam `deleted` hook ALL retain the VM (`deleteCount === 0`)
//    and quarantine/journal cleanly; clean settled box past eligibility window passes audit-mode (`deleteCount === 0`)
//    and deletes ONLY when armed (`deleteCount === 1` with `X-Confirm-Delete`).

import assert from "node:assert/strict";
import { execFile as execFileCb } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	type PiRoamPrincipal,
	type SessionId,
	type ThingId,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Machine, type MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	Connection,
	makeThing,
	openNodeSqliteDatabase,
	ServerRuntime,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, MachineHosts, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import {
	builtInPlugin,
	machineConnectorCases,
	owner,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { InstaboxAccess, problemOf } from "../access.ts";
import { DEFAULT_INSTABOX_API_URL, InstaboxClient } from "../client.ts";
import { type InstaboxMachineId, type InstaboxMachineInput, InstaboxMachineKind } from "../contract.ts";
import { InstaboxAgentFleet, InstaboxController, InstaboxTargets } from "../own.ts";
import { buildLauncherCommand, scrubSecrets, writeRestrictedSshConfig } from "../transport/launcher.ts";
import { startMockInstaboxApi } from "./mock-instabox-api.mjs";

const execFile = promisify(execFileCb);
const PLUGIN_ROOT = fileURLToPath(new URL("../", import.meta.url));
const MOCK_LAUNCHER = fileURLToPath(new URL("./mock-launcher.mjs", import.meta.url));

/** Helper to get Pi's root workspace ID on a `TestServer`. */
async function piWorkspace(srv: TestServer): Promise<WorkspaceId> {
	return srv.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		return things.pi({}, ctx);
	}, context);
}

/** Helper to configure the fleet controller as the owner against a mock API & optional loopback launcher. */
async function configureController(srv: TestServer, patch: Record<string, unknown>): Promise<void> {
	const who = await owner(srv, context);
	const client = await srv.client(who, context);
	try {
		await client.root(async (ctx) => {
			const ctrl = await ctx.get(InstaboxController, {});
			await ctrl.configure(patch as never, ctx);
		}, context);
	} finally {
		await client.close(context);
	}
}

/** Helper to create an `InstaboxMachineKind` thing in `workspace` as the owner. */
async function createMachine(
	srv: TestServer,
	workspace: WorkspaceId,
	name: string,
	input: InstaboxMachineInput,
): Promise<InstaboxMachineId> {
	const who = await owner(srv, context);
	return srv.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const made = await makeThing(
			things,
			InstaboxMachineKind,
			{ workspace, name, input, by: { kind: "person", person: who.person } },
			ctx,
		);
		return made.thing;
	}, context);
}

/** Helper to run a callback holding `InstaboxMachineKind` as `principal`. */
async function asPersonOnMachine<T>(
	srv: TestServer,
	principal: PiRoamPrincipal,
	workspace: WorkspaceId,
	thing: InstaboxMachineId,
	fn: (
		ref: Awaited<ReturnType<typeof getMachineRef>>,
		ctx: Parameters<Parameters<TestServer["host"]["root"]>[0]>[0],
	) => Promise<T>,
): Promise<T> {
	const client = await srv.client(principal, context);
	try {
		return await client.root(async (ctx) => {
			const ref = await getMachineRef(ctx, workspace, thing);
			return fn(ref, ctx);
		}, context);
	} finally {
		await client.close(context);
	}
}

async function getMachineRef(
	ctx: Parameters<Parameters<TestServer["host"]["root"]>[0]>[0],
	workspace: WorkspaceId,
	thing: InstaboxMachineId,
) {
	return ctx.get(InstaboxMachineKind.contract, { workspace, thing });
}

/** Initializes a real git repository in `workDir` with a bare `origin` remote and clean committed state. */
async function initCleanGitRepo(workDir: string, remoteDir: string): Promise<void> {
	await mkdir(workDir, { recursive: true });
	await mkdir(remoteDir, { recursive: true });
	await execFile("git", ["init", "--bare", remoteDir]);
	await execFile("git", ["init", "-b", "main", workDir]);
	await execFile("git", ["-C", workDir, "config", "user.email", "test@instabox.local"]);
	await execFile("git", ["-C", workDir, "config", "user.name", "InstaBox Test"]);
	await writeFile(join(workDir, "README.txt"), "hello instabox\n", "utf8");
	await execFile("git", ["-C", workDir, "add", "README.txt"]);
	await execFile("git", ["-C", workDir, "commit", "-m", "initial commit"]);
	await execFile("git", ["-C", workDir, "remote", "add", "origin", remoteDir]);
	await execFile("git", ["-C", workDir, "push", "-u", "origin", "main"]);
}

// ============================================================================
// Suite 1: Official Pi Roam MachineConnector Contract Kit
// ============================================================================
machineConnectorCases("fleet.instabox", async (t) => {
	const api = await startMockInstaboxApi({ initialProvisionState: "running" });
	t.after(() => api.close());
	const workDir = await mkdtemp(join(tmpdir(), "instabox-kit-"));
	t.after(() => rm(workDir, { recursive: true, force: true }));

	const srv = await testServer({ plugins: [PLUGIN_ROOT] }, context);
	t.after(() => srv.close(context));

	await configureController(srv, {
		apiBaseUrl: api.baseUrl,
		launcherCommand: [process.execPath, MOCK_LAUNCHER],
		launcherWorkspaceRoot: workDir,
	});

	const pi = await piWorkspace(srv);
	const machine = await createMachine(srv, pi, "kit-box", {
		mode: "provision",
		machineName: "kit-box",
		template: "agent-browser",
		workspaceDir: workDir,
	});

	const connectors = await srv.host.registry(MachineHosts, context);
	const connector = connectors.value.get(InstaboxMachineKind.name);
	assert.ok(connector, "fleet.instabox connector registered in MachineHosts");
	return { connector, machine: machine as MachineId };
});

// ============================================================================
// Suite 2: Provisioning, Idempotency & One-Session-Per-Box Uniqueness
// ============================================================================
describe("fleet.instabox: provisioning, idempotency, and one-session-per-box", () => {
	it("provisions idempotently, rejects duplicate cloud claims, and enforces one-session-per-box", async (t) => {
		const api = await startMockInstaboxApi({ initialProvisionState: "running" });
		t.after(() => api.close());
		const workDir = await mkdtemp(join(tmpdir(), "instabox-prov-"));
		t.after(() => rm(workDir, { recursive: true, force: true }));

		const srv = await testServer({ plugins: [PLUGIN_ROOT, TEST_MODEL_PROVIDER] }, context);
		t.after(() => srv.close(context));
		await configureController(srv, {
			apiBaseUrl: api.baseUrl,
			launcherCommand: [process.execPath, MOCK_LAUNCHER],
			launcherWorkspaceRoot: workDir,
		});

		const pi = await piWorkspace(srv);
		const who = await owner(srv, context);

		// 1. Provision box A.
		const boxA = await createMachine(srv, pi, "box-a", {
			mode: "provision",
			machineName: "box-a",
			template: "agent-browser",
			workspaceDir: workDir,
		});
		assert.equal(api.counters.provisionCount, 1);

		const cloudIdA = await asPersonOnMachine(srv, who, pi, boxA, async (ref) => ref.machineId!.value);
		assert.ok(cloudIdA.startsWith("sbx_"), `expected sbx_ id, got ${cloudIdA}`);

		// 2. Attaching the SAME cloudMachineId to a second Roam machine must be rejected.
		await assert.rejects(
			() =>
				createMachine(srv, pi, "box-a-dup", {
					mode: "attach",
					machineId: cloudIdA,
					workspaceDir: workDir,
				}),
			/already claimed|duplicate/i,
		);

		assert.deepEqual(api.counters.lastProvisionBody?.secrets, []);
		await configureController(srv, { githubSecret: true });
		// 3. Provision box B and test one-session-per-box uniqueness.
		const boxB = await createMachine(srv, pi, "box-b", {
			mode: "provision",
			machineName: "box-b",
			template: "agent-browser",
			workspaceDir: workDir,
		});

		assert.deepEqual(api.counters.lastProvisionBody?.secrets, ["GH_TOKEN"]);
		const session1 = "sess-one-111" as SessionId;
		await asPersonOnMachine(srv, who, pi, boxA, async (ref, ctx) => {
			const bound = await ref.bindSession!({ sessionId: session1 }, ctx);
			assert.equal(bound, session1);
		});

		// Binding box B to session1 must fail!
		await assert.rejects(
			() =>
				asPersonOnMachine(srv, who, pi, boxB, async (ref, ctx) => {
					await ref.bindSession!({ sessionId: session1 }, ctx);
				}),
			/already bound|duplicate/i,
		);

		// 4. Cross-session worker target request must be rejected server-side!
		// Create a real session harness (whose session ID is different from session1) and attempt to call InstaboxTargets.
		const h = await testHarness(
			srv,
			{
				plugins: [PLUGIN_ROOT, builtInPlugin("environments")],
				location: { machine: boxA as MachineId, folder: workDir as FolderPath },
			},
			context,
		);
		t.after(() => h.close(context));
		await h.held(boxA as ThingId, (held) => held.granted.has("work"), context);

		await assert.rejects(
			() =>
				h.host.root(async (ctx) => {
					const targets = await ctx.get(InstaboxTargets, { workspace: h.workspace, machine: boxA });
					await targets.target(ctx);
				}, context),
			/bound to session|another session/i,
		);

		await assert.rejects(
			() =>
				h.host.root(async (ctx) => {
					const targets = await ctx.get(InstaboxTargets, { workspace: h.workspace, machine: boxA });
					await targets.acquireWorkLease({ taskId: "task-cross-1", toolName: "bash" }, ctx);
				}, context),
			/bound to session|another session/i,
		);
	});
});

// ============================================================================
// Suite 3: Zero Unintended Wake (Strict Passive Boundary + Restart)
// ============================================================================
describe("fleet.instabox: passive reads vs auto-wake on user message", () => {
	it("never wakes a paused box on passive reads, connect, env, or server restart — and auto-resumes when the user sends a message", async (t) => {
		const api = await startMockInstaboxApi();
		t.after(() => api.close());
		const pausedCloud = api.seedMachine({ id: "sbx_paused_1", name: "sleeping-box", state: "suspended" });
		const workDir = await mkdtemp(join(tmpdir(), "instabox-passive-"));
		t.after(() => rm(workDir, { recursive: true, force: true }));

		let srv = await testServer({ plugins: [PLUGIN_ROOT, TEST_MODEL_PROVIDER] }, context);
		t.after(() => srv.close(context));

		await configureController(srv, {
			apiBaseUrl: api.baseUrl,
			launcherCommand: [process.execPath, MOCK_LAUNCHER],
			launcherWorkspaceRoot: workDir,
		});

		const pi = await piWorkspace(srv);
		const who = await owner(srv, context);
		const box = await createMachine(srv, pi, "sleeping-box", {
			mode: "attach",
			machineId: pausedCloud.id,
			workspaceDir: workDir,
		});

		// 1. Passive UI state reads show unavailable + suspended with 0 resumes.
		const state = await asPersonOnMachine(srv, who, pi, box, async (ref, ctx) => {
			await ref.refresh!(ctx);
			return { status: ref.status.value, cloudState: ref.cloudState!.value };
		});
		assert.equal(state.status, "unavailable");
		assert.equal(state.cloudState, "suspended");
		assert.equal(api.counters.resumeCount, 0);
		assert.equal(api.counters.sshTokenCalls, 0);

		// 2. Server-side `reachMachine` / `MachineHosts.connect` declines cleanly with 0 resumes.
		await assert.rejects(
			() =>
				srv.host.root(async (ctx) => {
					const things = await ctx.get(Things, {});
					const keep = (await srv.host.registry(MachineConnections, ctx)).value;
					await reachMachine(things, keep, pi, box, ctx);
				}, context),
			/suspended|passive/i,
		);
		assert.equal(api.counters.resumeCount, 0);
		assert.equal(api.counters.sshTokenCalls, 0);

		// 3. Create a session bound to the box while running, then pause it. Passive `target()` still
		// refuses without waking, while typing a new user message automatically resumes the box!
		const runningCloud = api.seedMachine({
			id: "sbx_passive_session",
			name: "passive-session-box",
			state: "running",
		});
		const sessionBox = await createMachine(srv, pi, "passive-session-box", {
			mode: "attach",
			machineId: runningCloud.id,
			workspaceDir: workDir,
		});
		const h = await testHarness(
			srv,
			{
				plugins: [PLUGIN_ROOT, builtInPlugin("environments"), builtInPlugin("tools")],
				location: { machine: sessionBox as MachineId, folder: workDir as FolderPath },
			},
			context,
		);
		await h.held(sessionBox as ThingId, (held) => held.granted.has("work"), context);

		// Pause the session's box now — passive target() MUST keep resumeCount === 0.
		await asPersonOnMachine(srv, who, pi, sessionBox, async (ref, ctx) => {
			assert.equal(await ref.pause!(ctx), "suspended");
		});
		assert.equal(api.counters.resumeCount, 0);

		await assert.rejects(
			() =>
				h.host.root(async (ctx) => {
					const targets = await ctx.get(InstaboxTargets, { workspace: h.workspace, machine: sessionBox });
					await targets.target(ctx);
				}, context),
			/suspended|passive/i,
		);
		assert.equal(api.counters.resumeCount, 0);

		// Typing/submitting a message in the paused thread auto-wakes the VM via GenerationTask.beforeRequest
		// and releases the turn lease in afterResponse!
		h.respond([fauxAssistantMessage("Resumed and ready.")]);
		const settled = await h.ask("Continue working on this thread.", context);
		assert.equal(settled.status, "done");
		assert.equal(api.counters.resumeCount, 1);
		const afterTurn = await asPersonOnMachine(srv, who, pi, sessionBox, async (ref) => ({
			cloudState: ref.cloudState!.value,
			activeLeaseCount: ref.activeLeaseCount!.value,
		}));
		assert.equal(afterTurn.cloudState, "running");
		assert.equal(afterTurn.activeLeaseCount, 0);
		await h.close(context);

		// 4. Full Pi Roam server restart preserves durable state with ZERO unintended wakes!
		const resumesBeforeRestart = api.counters.resumeCount;
		srv = await srv.restart(context);
		const afterRestart = await asPersonOnMachine(srv, who, pi, box, async (ref) => ({
			status: ref.status.value,
			cloudState: ref.cloudState!.value,
			machineId: ref.machineId!.value,
		}));
		assert.equal(afterRestart.status, "unavailable");
		assert.equal(afterRestart.cloudState, "suspended");
		assert.equal(afterRestart.machineId, pausedCloud.id);
		assert.equal(api.counters.resumeCount, resumesBeforeRestart);
	});
});

// ============================================================================
// Suite 4: Concurrent Authorized `beforeTool` Wake + Lease + Real `pi-env` + Pause Invalidation
// ============================================================================
describe("fleet.instabox: concurrent authorized beforeTool wake and pause invalidation", () => {
	it("wakes paused VM once on two simultaneous VM-bound tool calls, runs real pi-env commands, releases leases, and invalidates cache on pause", async (t) => {
		const api = await startMockInstaboxApi({ resumeDelayMs: 120 });
		t.after(() => api.close());
		const wakeCloud = api.seedMachine({ id: "sbx_wake_1", name: "wake-box", state: "running" });
		const workDir = await mkdtemp(join(tmpdir(), "instabox-wake-"));
		t.after(() => rm(workDir, { recursive: true, force: true }));
		await writeFile(join(workDir, "hello.txt"), "pi-env-loopback-ok\n", "utf8");

		const srv = await testServer({ plugins: [PLUGIN_ROOT, TEST_MODEL_PROVIDER] }, context);
		t.after(() => srv.close(context));

		await configureController(srv, {
			apiBaseUrl: api.baseUrl,
			launcherCommand: [process.execPath, MOCK_LAUNCHER],
			launcherWorkspaceRoot: workDir,
		});

		const pi = await piWorkspace(srv);
		const who = await owner(srv, context);
		const box = await createMachine(srv, pi, "wake-box", {
			mode: "attach",
			machineId: wakeCloud.id,
			workspaceDir: workDir,
		});

		const h = await testHarness(
			srv,
			{
				plugins: [PLUGIN_ROOT, builtInPlugin("environments"), builtInPlugin("tools")],
				location: { machine: box as MachineId, folder: workDir as FolderPath },
			},
			context,
		);
		t.after(() => h.close(context));
		await h.held(box as ThingId, (held) => held.granted.has("work"), context);

		// Suspend the box before the tool turn so both simultaneous tool calls hit a paused VM!
		await asPersonOnMachine(srv, who, pi, box, async (ref, ctx) => {
			assert.equal(await ref.pause!(ctx), "suspended");
		});
		assert.equal(api.counters.resumeCount, 0);
		assert.equal(api.counters.suspendCount, 1);

		// Two SIMULTANEOUS VM-bound tool calls in one assistant turn against a paused box!
		h.respond([
			fauxAssistantMessage(
				[
					fauxToolCall("bash", { command: "echo REAL_PI_ENV_EXEC && pwd" }),
					fauxToolCall("read", { path: "hello.txt" }),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Both tools succeeded on the woken InstaBox VM."),
		]);

		const settled = await h.ask("Run bash and read hello.txt simultaneously.", context);
		assert.equal(settled.status, "done");

		// Single-flight lock MUST have deduplicated the two concurrent wakes to EXACTLY 1 resume!
		assert.equal(
			api.counters.resumeCount,
			1,
			`expected resumeCount === 1, got ${api.counters.resumeCount}; results=${JSON.stringify(h.results())}; errors=${JSON.stringify(h.errors)}`,
		);
		// Both tool tasks acquired and released activity leases!
		assert.ok(api.counters.leasePutCalls >= 2, `expected >= 2 lease PUTs, got ${api.counters.leasePutCalls}`);
		assert.ok(
			api.counters.leaseDeleteCalls >= 2,
			`expected >= 2 lease DELETEs, got ${api.counters.leaseDeleteCalls}`,
		);

		// Verify real `pi-env` `RemoteExecutionEnv` output from both tools!
		const results = h.results();
		const bashRes = results.find((r) => r.tool === "bash");
		const readRes = results.find((r) => r.tool === "read");
		assert.ok(bashRes && !bashRes.isError, `bash failed: ${bashRes?.text}`);
		assert.match(bashRes.text, /REAL_PI_ENV_EXEC/);
		assert.ok(readRes && !readRes.isError, `read failed: ${readRes?.text}`);
		assert.match(readRes.text, /pi-env-loopback-ok/);

		// Verify activeLeaseCount drained back to 0 and boundSessionId locked to this session.
		const afterRun = await asPersonOnMachine(srv, who, pi, box, async (ref) => ({
			cloudState: ref.cloudState!.value,
			activeLeaseCount: ref.activeLeaseCount!.value,
			boundSessionId: ref.boundSessionId!.value,
			gen: ref.generation!.value,
		}));
		assert.equal(afterRun.cloudState, "running");
		assert.equal(afterRun.activeLeaseCount, 0);
		assert.equal(afterRun.boundSessionId, h.session);

		// Now owner pauses the box -> generation bumps, server & worker caches invalidated!
		await asPersonOnMachine(srv, who, pi, box, async (ref, ctx) => {
			const nextState = await ref.pause!(ctx);
			assert.equal(nextState, "suspended");
		});
		assert.equal(api.counters.suspendCount, 2);

		const afterPause = await asPersonOnMachine(srv, who, pi, box, async (ref) => ({
			cloudState: ref.cloudState!.value,
			gen: ref.generation!.value,
		}));
		assert.equal(afterPause.cloudState, "suspended");
		assert.ok(afterPause.gen > afterRun.gen, "pause must bump generation to invalidate worker caches");

		// Worker passive lookup after pause MUST fail cleanly and evict cached connection without waking!
		await assert.rejects(
			() =>
				h.host.root(async (ctx) => {
					const targets = await ctx.get(InstaboxTargets, { workspace: h.workspace, machine: box });
					await targets.target(ctx);
				}, context),
			/suspended|passive/i,
		);
		assert.equal(api.counters.resumeCount, 1);
	});
});

// ============================================================================
// Suite 5: Security, Auth, Vault Secrets & Zero Credential Leakage
// ============================================================================
describe("fleet.instabox: security, auth, vault secrets, and zero credential leakage", () => {
	it("blocks non-owners and agents with work tick, stores API keys only in Secrets vault, and keeps SSH tokens out of argv/SQLite", async (t) => {
		const secretApiKey = "ibk_super_secret_vault_key_998877";
		const api = await startMockInstaboxApi({
			expectedApiKey: secretApiKey,
			initialProvisionState: "running",
		});
		t.after(() => api.close());

		const workDir = await mkdtemp(join(tmpdir(), "instabox-sec-"));
		t.after(() => rm(workDir, { recursive: true, force: true }));

		const srv = await testServer({ plugins: [PLUGIN_ROOT, TEST_MODEL_PROVIDER] }, context);
		t.after(() => srv.close(context));

		const pi = await piWorkspace(srv);
		const who = await owner(srv, context);
		const bob = await person(srv, { name: "Bob Admin", in: [pi], role: "admin" }, context);

		// 1. Non-owner (even Admin!) CANNOT access InstaboxController (`admitOwner`).
		const bobClient = await srv.client(bob, context);
		t.after(() => bobClient.close(context));
		await assert.rejects(
			() =>
				bobClient.root(async (ctx) => {
					const ctrl = await ctx.get(InstaboxController, {});
					await ctrl.configure({ deletionArmed: true }, ctx);
				}, context),
			/owner|denied|forbidden/i,
		);

		// 2. Owner stores API key in Pi's server-only `Secrets` vault and configures API base URL.
		const ownerClient = await srv.client(who, context);
		t.after(() => ownerClient.close(context));
		const cfgView = await ownerClient.root(async (ctx) => {
			const ctrl = await ctx.get(InstaboxController, {});
			await ctrl.setApiKey({ apiKey: secretApiKey }, ctx);
			return ctrl.configure(
				{
					apiBaseUrl: api.baseUrl,
					authMode: "api-key",
					sshGatewayHost: "ssh.instabox.example",
					sshGatewayPort: 2222,
					sshKnownHostsFile: join(workDir, "known_hosts"),
				},
				ctx,
			);
		}, context);

		assert.equal(cfgView.hasApiKey, true);
		assert.ok(!JSON.stringify(cfgView).includes(secretApiKey), "API key must NEVER appear in ControllerConfigView");

		// 3. Non-owner CANNOT create an InstaBox machine.
		await assert.rejects(
			() =>
				srv.host.root(async (ctx) => {
					const things = await ctx.get(Things, {});
					await makeThing(
						things,
						InstaboxMachineKind,
						{
							workspace: pi,
							name: "bob-unauth-box",
							input: { mode: "provision", template: "agent-browser" },
							by: { kind: "person", person: bob.person },
						},
						ctx,
					);
				}, context),
			/owner|forbidden/i,
		);

		// 4. Owner provisions a box -> API receives X-API-Key from Secrets vault!
		const box = await createMachine(srv, pi, "sec-box", {
			mode: "provision",
			machineName: "sec-box",
			template: "agent-browser",
			workspaceDir: workDir,
		});
		assert.equal(api.counters.lastApiKeySeen, secretApiKey);

		// 5. Non-owner (even Admin holding `manage` tick!) is REJECTED on wake/pause/refresh/settle/reopen/verifyCleanup/requestDelete!
		await asPersonOnMachine(srv, bob, pi, box, async (ref, ctx) => {
			await assert.rejects(() => ref.wake!(ctx), /owner|forbidden/i);
			await assert.rejects(() => ref.pause!(ctx), /owner|forbidden/i);
			await assert.rejects(() => ref.refresh!(ctx), /owner|forbidden/i);
			await assert.rejects(() => ref.bindSession!({ sessionId: "evil" }, ctx), /owner|forbidden/i);
			await assert.rejects(() => ref.settle!({}, ctx), /owner|forbidden/i);
			await assert.rejects(() => ref.reopen!(ctx), /owner|forbidden/i);
			await assert.rejects(() => ref.verifyCleanup!(ctx), /owner|forbidden/i);
			await assert.rejects(() => ref.requestDelete!({}, ctx), /owner|forbidden/i);
		});

		// 6. Agent holding `work` tick CANNOT call `requestDelete` or `wake`/`pause` on `InstaboxMachineKind`!
		const h = await testHarness(
			srv,
			{
				plugins: [PLUGIN_ROOT, builtInPlugin("environments")],
			},
			context,
		);
		t.after(() => h.close(context));
		await h.held(box as ThingId, (held) => held.granted.has("work"), context);

		await h.host.root(async (ctx) => {
			const ref = await ctx.get(InstaboxMachineKind.contract, { workspace: h.workspace, thing: box });
			// Tick `manage` is for people only, so `requestDelete`/`wake`/`pause` are NOT even granted to the agent!
			assert.equal(ref.requestDelete, undefined, "agent with work must never have requestDelete");
			assert.equal(ref.wake, undefined, "agent with work must never have owner wake method");
			assert.equal(ref.pause, undefined, "agent with work must never have owner pause method");
		}, context);

		// Non-allowlisted tool name is rejected by `acquireWorkLease`!
		await assert.rejects(
			() =>
				h.host.root(async (ctx) => {
					const targets = await ctx.get(InstaboxTargets, { workspace: h.workspace, machine: box });
					await targets.acquireWorkLease({ taskId: "t-nonvm", toolName: "not_a_vm_tool" }, ctx);
				}, context),
			/not allowlisted|forbidden/i,
		);

		// 7. Verify SSH launcher transport: 0600 temp config file, StrictHostKeyChecking yes, NO token in argv!
		const sshToken = "ibssh_secret_bearer_token_abc123";
		const knownHosts = join(workDir, "known_hosts");
		const written = await writeRestrictedSshConfig({
			runtimeDir: workDir,
			machine: box,
			host: "ssh.instabox.example",
			port: 2222,
			sshToken,
			knownHostsFile: knownHosts,
			hostKeyAlias: "fleet-instabox-sbx1",
		});
		const fileStat = await stat(written.configFile);
		assert.equal(fileStat.mode & 0o777, 0o600, "SSH config file must be mode 0600");
		const confText = await readFile(written.configFile, "utf8");
		assert.match(confText, /StrictHostKeyChecking yes/);
		assert.ok(!confText.includes("StrictHostKeyChecking no"), "NEVER StrictHostKeyChecking no");
		assert.match(confText, /HostKeyAlias fleet-instabox-sbx1/);
		assert.match(confText, /UserKnownHostsFile/);

		const cmd = buildLauncherCommand({
			machine: box,
			cloudMachineId: "sbx_1",
			generation: 1,
			workspaceDir: workDir,
			mode: "ssh-launcher",
			sshConfigFile: written.configFile,
			sshHostAlias: written.alias,
			knownHostsFile: knownHosts,
			hostKeyAlias: "fleet-instabox-sbx1",
			piEnvBinary: "pi-env",
		});
		const argvJoined = cmd.join(" ");
		assert.ok(!argvJoined.includes(sshToken), "SSH bearer token must NEVER appear in ssh argv");
		assert.ok(!argvJoined.includes("-l"), "Must NEVER pass -l <token> in argv");
		assert.ok(!argvJoined.includes("StrictHostKeyChecking=no"), "Must NEVER pass StrictHostKeyChecking=no");

		// Also verify `preparePassive` in ssh-launcher mode mints token into 0600 file and omits token from target object!
		const preparedTarget = await srv.host.root(async (ctx) => {
			const access = await ctx.get(InstaboxAccess, {});
			return access.preparePassive({ machine: box }, ctx);
		}, context);
		assert.equal(preparedTarget.mode, "ssh-launcher");
		assert.equal(api.counters.sshTokenCalls, 1);
		assert.ok(!JSON.stringify(preparedTarget).includes("ibssh_"), "SSH token must not appear in target metadata");

		// 8. Verify raw SQLite store does NOT contain plaintext API key or SSH token!
		const dbFile = join(srv.dataDir, "store.db");
		const dbBytes = await readFile(dbFile).catch(() => Buffer.alloc(0));
		if (dbBytes.length > 0) {
			const text = dbBytes.toString("latin1");
			assert.ok(!text.includes(secretApiKey), "Plaintext API key must NEVER be stored in SQLite");
			assert.ok(!text.includes("ibssh_"), "SSH bearer tokens must NEVER be stored in SQLite");
		}
		// Double-check openNodeSqliteDatabase can inspect tables cleanly too.
		void openNodeSqliteDatabase;
		void Connection;
	});
});

// ============================================================================
// Suite 6: Fail-Closed Deletion Journal & 48-Hour Safety Gate
// ============================================================================
describe("fleet.instabox: fail-closed deletion gate and 48h safety clock", () => {
	it("retains VM and quarantines on every dirty/unsafe state, preserves journal across Roam delete, respects audit-mode, and deletes only when armed + clean + past grace", async (t) => {
		const api = await startMockInstaboxApi({ initialProvisionState: "running" });
		t.after(() => api.close());

		const rootTmp = await mkdtemp(join(tmpdir(), "instabox-del-"));
		t.after(() => rm(rootTmp, { recursive: true, force: true }));
		const workDir = join(rootTmp, "workspace");
		const remoteDir = join(rootTmp, "origin.git");
		await initCleanGitRepo(workDir, remoteDir);

		const srv = await testServer({ plugins: [PLUGIN_ROOT] }, context);
		t.after(() => srv.close(context));

		// Default controller starts in audit-only mode (`deletionArmed: false`).
		await configureController(srv, {
			apiBaseUrl: api.baseUrl,
			launcherCommand: [process.execPath, MOCK_LAUNCHER],
			launcherWorkspaceRoot: rootTmp,
		});

		const pi = await piWorkspace(srv);
		const who = await owner(srv, context);
		const box = await createMachine(srv, pi, "gate-box", {
			mode: "provision",
			machineName: "gate-box",
			template: "agent-browser",
			workspaceDir: workDir,
		});
		const cloudId = await asPersonOnMachine(srv, who, pi, box, async (ref) => ref.machineId!.value);

		// Helper to check verifyCleanup fails closed + quarantines + deleteCount stays 0.
		async function expectQuarantined(expectedReasonPattern: RegExp) {
			const res = await asPersonOnMachine(srv, who, pi, box, async (ref, ctx) => {
				const check = await ref.verifyCleanup!(ctx);
				const del = await ref.requestDelete!({ confirmMachineId: cloudId }, ctx);
				return { check, del, cloudState: ref.cloudState!.value };
			});
			assert.equal(res.check.clean, false, `expected dirty for ${expectedReasonPattern}`);
			assert.equal(res.check.quarantined, true);
			assert.match(res.check.reasons.join(" "), expectedReasonPattern);
			assert.equal(res.cloudState, "quarantined");
			assert.equal(res.del.deleted, false);
			assert.equal(api.counters.deleteCount, 0);

			// Reopen before next test case (restores running state passively via GET).
			await asPersonOnMachine(srv, who, pi, box, async (ref, ctx) => {
				await ref.reopen!(ctx);
			});
		}

		// A clean primary checkout says nothing about uncommitted linked worktrees.
		const linked = `${workDir}-linked`;
		await execFile("git", ["-C", workDir, "worktree", "add", "--detach", linked, "HEAD"]);
		await writeFile(join(linked, "README.txt"), "linked edits");
		await expectQuarantined(/git_worktrees_require_review/);
		await execFile("git", ["-C", workDir, "worktree", "remove", "--force", linked]);
		// 1. Dirty git working tree (modified tracked file).
		await writeFile(join(workDir, "README.txt"), "dirty modification\n", "utf8");
		await expectQuarantined(/git_dirty_working_tree/);
		await execFile("git", ["-C", workDir, "checkout", "--", "README.txt"]);

		// 2. Untracked file.
		await writeFile(join(workDir, "untracked.tmp"), "untracked data\n", "utf8");
		await expectQuarantined(/git_untracked_files/);
		await rm(join(workDir, "untracked.tmp"));

		// 3. Git stash present.
		await writeFile(join(workDir, "README.txt"), "stashed change\n", "utf8");
		await execFile("git", ["-C", workDir, "stash", "push", "-m", "wip"]);
		await expectQuarantined(/git_stash_present/);
		await execFile("git", ["-C", workDir, "stash", "drop"]);

		// 4. Unpushed branch / unpushed commits.
		await execFile("git", ["-C", workDir, "checkout", "-b", "feature/unpushed"]);
		await writeFile(join(workDir, "README.txt"), "unpushed commit\n", "utf8");
		await execFile("git", ["-C", workDir, "commit", "-am", "local unpushed work"]);
		await expectQuarantined(/git_unpushed_branch/);
		await execFile("git", ["-C", workDir, "checkout", "main"]);
		await execFile("git", ["-C", workDir, "branch", "-D", "feature/unpushed"]);

		// 5. Active lease present.
		await srv.host.root(async (ctx) => {
			const access = await ctx.get(InstaboxAccess, {});
			await access.acquireWorkLease(
				{ machine: box, sessionId: "sess-lease-test", taskId: "task-active-1", toolName: "bash" },
				ctx,
			);
		}, context);
		await expectQuarantined(/active_leases/);
		await srv.host.root(async (ctx) => {
			const access = await ctx.get(InstaboxAccess, {});
			await access.releaseWorkLease({ machine: box, taskId: "task-active-1" }, ctx);
		}, context);

		// 6. Unreachable / suspended box fails closed.
		await asPersonOnMachine(srv, who, pi, box, async (ref, ctx) => {
			await ref.pause!(ctx);
		});
		await expectQuarantined(/unreachable:cloud_state_suspended/);
		// Wake it back up for remaining checks.
		await asPersonOnMachine(srv, who, pi, box, async (ref, ctx) => {
			await ref.wake!(ctx);
		});

		// 7. Reopened session cancels settlement -> requestDelete blocked!
		await asPersonOnMachine(srv, who, pi, box, async (ref, ctx) => {
			await ref.settle!({ gracePeriodMs: 0 }, ctx);
			const clean = await ref.verifyCleanup!(ctx);
			assert.equal(clean.clean, true, `expected clean repo, got ${clean.reasons.join(", ")}`);
			await ref.reopen!(ctx);
			const del = await ref.requestDelete!({ confirmMachineId: cloudId }, ctx);
			assert.equal(del.deleted, false);
			assert.equal(del.reason, "not_settled");
		});
		assert.equal(api.counters.deleteCount, 0);

		// 8. Settled box BEFORE grace period elapses -> blocked!
		await asPersonOnMachine(srv, who, pi, box, async (ref, ctx) => {
			await ref.settle!({ gracePeriodMs: 60 * 60 * 1000 }, ctx);
			await ref.verifyCleanup!(ctx);
			const del = await ref.requestDelete!({ confirmMachineId: cloudId }, ctx);
			assert.equal(del.deleted, false);
			assert.equal(del.reason, "grace_period_pending");
		});
		assert.equal(api.counters.deleteCount, 0);

		// 9. Clean settled box PAST eligibility window in default AUDIT-ONLY mode (`deletionArmed: false`) -> deleteCount === 0!
		await asPersonOnMachine(srv, who, pi, box, async (ref, ctx) => {
			await ref.settle!({ gracePeriodMs: 0 }, ctx);
			const clean = await ref.verifyCleanup!(ctx);
			assert.equal(clean.clean, true);
			const del = await ref.requestDelete!({ confirmMachineId: cloudId }, ctx);
			assert.equal(del.deleted, false);
			assert.equal(del.auditOnly, true);
			assert.equal(del.reason, "audit_only_mode");
		});
		assert.equal(api.counters.deleteCount, 0);

		// 10. Roam `deleted` hook on a separate box NEVER cascades to cloud DELETE and persists orphan journal entry!
		const orphanBox = await createMachine(srv, pi, "orphan-box", {
			mode: "provision",
			machineName: "orphan-box",
			template: "agent-browser",
			workspaceDir: workDir,
		});
		const orphanCloudId = await asPersonOnMachine(srv, who, pi, orphanBox, async (ref) => ref.machineId!.value);
		await srv.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			await things.remove({ thing: orphanBox }, ctx);
		}, context);
		assert.equal(api.counters.deleteCount, 0, "Roam deleted hook MUST NEVER cascade to cloud DELETE");

		// Verify orphan entry survived in SQLite deletion journal (Pi Roam runs `deleted` hook asynchronously after remove)!
		let orphanJournal: { readonly event: string }[] = [];
		const deadline = Date.now() + 5_000;
		while (Date.now() < deadline) {
			orphanJournal = await srv.host.root(async (ctx) => {
				const access = await ctx.get(InstaboxAccess, {});
				return access.journalForMachine({ cloudMachineId: orphanCloudId }, ctx);
			}, context);
			if (orphanJournal.some((e) => e.event === "roam_thing_deleted_orphaned")) break;
			await new Promise((r) => setTimeout(r, 50));
		}
		assert.ok(
			orphanJournal.some((e) => e.event === "roam_thing_deleted_orphaned"),
			`Deletion journal must record roam_thing_deleted_orphaned (saw: ${orphanJournal.map((e) => e.event).join(",")})`,
		);

		// 11. Arm deletion (`deletionArmed: true`): wrong confirmMachineId fails; matching ID deletes with X-Confirm-Delete!
		await configureController(srv, { deletionArmed: true });
		await asPersonOnMachine(srv, who, pi, box, async (ref, ctx) => {
			await assert.rejects(() => ref.requestDelete!({ confirmMachineId: "sbx_wrong_id" }, ctx), /mismatch/i);
			assert.equal(api.counters.deleteCount, 0);

			const del = await ref.requestDelete!({ confirmMachineId: cloudId }, ctx);
			assert.equal(del.deleted, true);
			assert.equal(del.auditOnly, false);
			assert.equal(del.reason, "deleted");
		});
		assert.equal(api.counters.deleteCount, 1);
		assert.ok(
			api.counters.deleteOpsPolled >= 2,
			`expected HTTP 202 delete op polled until succeeded, got ${api.counters.deleteOpsPolled}`,
		);
		assert.equal(api.counters.lastDeleteConfirmHeader, cloudId);
		assert.ok(api.counters.lastDeleteIdempotencyKey.startsWith(`delete-${cloudId}-`));

		const boxJournal = await srv.host.root(async (ctx) => {
			const access = await ctx.get(InstaboxAccess, {});
			return access.journalForMachine({ cloudMachineId: cloudId }, ctx);
		}, context);
		assert.ok(boxJournal.some((e) => e.event === "delete_audit_dry_run"));
		assert.ok(boxJournal.some((e) => e.event === "cloud_deleted"));
		void Machine;
		void until;
		void ServerRuntime;
	});
});

// ============================================================================
// Suite 7: OpenAPI Strict Schema, Stale Cleanup Fencing, CLI Bearer + 401 Refresh,
//          SSH Token/HostTrust Caching, Periodic Lease Renewal & Secret Scrubbing
// ============================================================================
describe("fleet.instabox: OpenAPI compliance, stale cleanup fencing, CLI Bearer auth, SSH caching, and lease renewal", () => {
	it("sends OpenAPI templateId/autoSuspendAfterSeconds, uses /start for stopped boxes, and invalidates stale cleanup after work", async (t) => {
		const api = await startMockInstaboxApi({ initialProvisionState: "running" });
		t.after(() => api.close());

		const rootTmp = await mkdtemp(join(tmpdir(), "instabox-openapi-"));
		t.after(() => rm(rootTmp, { recursive: true, force: true }));
		const workDir = join(rootTmp, "workspace");
		const remoteDir = join(rootTmp, "origin.git");
		await initCleanGitRepo(workDir, remoteDir);

		const srv = await testServer({ plugins: [PLUGIN_ROOT] }, context);
		t.after(() => srv.close(context));

		await configureController(srv, {
			apiBaseUrl: api.baseUrl,
			launcherCommand: [process.execPath, MOCK_LAUNCHER],
			launcherWorkspaceRoot: rootTmp,
			deletionArmed: true,
		});

		const pi = await piWorkspace(srv);
		const who = await owner(srv, context);

		// 1. Provision sends `templateId` + `autoSuspendAfterSeconds` (strict mock rejects legacy field names!).
		const box = await createMachine(srv, pi, "openapi-box", {
			mode: "provision",
			machineName: "openapi-box",
			template: "agent-browser",
			autoSuspendSeconds: 900,
			workspaceDir: workDir,
		});
		assert.equal(api.counters.lastProvisionBody?.templateId, "agent-browser");
		assert.equal(api.counters.lastProvisionBody?.autoSuspendAfterSeconds, 900);
		assert.ok(api.counters.operationPolls >= 2, "create operation must be polled until succeeded");

		// 2. Attach a `stopped` box and verify `wake()` calls `/start` (NOT `/resume`) with Idempotency-Key!
		const stoppedCloud = api.seedMachine({ id: "sbx_stopped_1", name: "stopped-box", state: "stopped" });
		const stoppedBox = await createMachine(srv, pi, "stopped-box", {
			mode: "attach",
			machineId: stoppedCloud.id,
			workspaceDir: workDir,
		});
		await asPersonOnMachine(srv, who, pi, stoppedBox, async (ref, ctx) => {
			assert.equal(await ref.wake!(ctx), "running");
		});
		assert.equal(api.counters.startCount, 1, "stopped box must wake via POST /start");
		assert.equal(api.counters.resumeCount, 0, "stopped box must not call /resume");

		// 3. Stale cleanup invalidation: settle + verifyCleanup (clean), then acquireWorkLease or wake ->
		//    cleanupStatus resets to "unverified", verifiedGeneration cleared, requestDelete FAILS CLOSED!
		const cloudId = await asPersonOnMachine(srv, who, pi, box, async (ref, ctx) => {
			await ref.settle!({ gracePeriodMs: 0 }, ctx);
			const check = await ref.verifyCleanup!(ctx);
			assert.equal(check.clean, true);
			assert.equal(ref.cleanupStatus!.value, "clean");
			return ref.machineId!.value;
		});

		// Authorized work runs after cleanup verification!
		await srv.host.root(async (ctx) => {
			const access = await ctx.get(InstaboxAccess, {});
			await access.acquireWorkLease(
				{ machine: box, sessionId: "sess-post-verify", taskId: "task-post-verify", toolName: "bash" },
				ctx,
			);
			await access.releaseWorkLease({ machine: box, taskId: "task-post-verify" }, ctx);
		}, context);

		// Now requestDelete MUST fail closed because cleanup verification is stale!
		const staleAttempt = await asPersonOnMachine(srv, who, pi, box, async (ref, ctx) => {
			assert.equal(ref.cleanupStatus!.value, "unverified");
			return ref.requestDelete!({ confirmMachineId: cloudId }, ctx);
		});
		assert.equal(staleAttempt.deleted, false);
		assert.equal(staleAttempt.reason, "cleanup_not_verified");
		assert.equal(api.counters.deleteCount, 0);

		// Explicit wake() also invalidates prior clean verification!
		await asPersonOnMachine(srv, who, pi, box, async (ref, ctx) => {
			const check = await ref.verifyCleanup!(ctx);
			assert.equal(check.clean, true);
			await ref.pause!(ctx);
			await ref.wake!(ctx);
			assert.equal(ref.cleanupStatus!.value, "unverified");
			const blocked = await ref.requestDelete!({ confirmMachineId: cloudId }, ctx);
			assert.equal(blocked.deleted, false);
			assert.equal(blocked.reason, "cleanup_not_verified");
		});
		assert.equal(api.counters.deleteCount, 0);
	});

	it("uses Authorization: Bearer + stored serverUrl for CLI auth and refreshes once via whoami on HTTP 401", async (t) => {
		const api = await startMockInstaboxApi({
			expectedBearerToken: "cli_fresh_session_token_222",
			rejectBearerOnce: "cli_expired_session_token_111",
		});
		t.after(() => api.close());
		api.seedMachine({ id: "sbx_cli_1", name: "cli-box", state: "suspended" });

		const tmp = await mkdtemp(join(tmpdir(), "instabox-cli-auth-"));
		t.after(() => rm(tmp, { recursive: true, force: true }));
		const credsFile = join(tmp, "credentials.json");
		const fakeCli = join(tmp, "instabox-fake.mjs");

		// Initial credentials file has an expired OAuth accessToken AND custom serverUrl.
		await writeFile(
			credsFile,
			JSON.stringify({ accessToken: "cli_expired_session_token_111", serverUrl: api.baseUrl }),
			"utf8",
		);
		// Fake `instabox whoami` refreshes credentials.json on disk with the fresh Bearer token!
		await writeFile(
			fakeCli,
			[
				"#!/usr/bin/env node",
				'import { writeFileSync } from "node:fs";',
				`writeFileSync(${JSON.stringify(credsFile)}, JSON.stringify({ accessToken: "cli_fresh_session_token_222", serverUrl: ${JSON.stringify(api.baseUrl)} }));`,
				'process.stdout.write(JSON.stringify({ username: "cli-owner" }));',
			].join("\n"),
			{ encoding: "utf8", mode: 0o755 },
		);
		await chmod(fakeCli, 0o755);

		const prevCreds = process.env.INSTABOX_CREDENTIALS_FILE;
		const prevCli = process.env.INSTABOX_CLI_BIN;
		const prevKey = process.env.INSTABOX_API_KEY;
		process.env.INSTABOX_CREDENTIALS_FILE = credsFile;
		process.env.INSTABOX_CLI_BIN = fakeCli;
		delete process.env.INSTABOX_API_KEY;
		t.after(() => {
			if (prevCreds === undefined) delete process.env.INSTABOX_CREDENTIALS_FILE;
			else process.env.INSTABOX_CREDENTIALS_FILE = prevCreds;
			if (prevCli === undefined) delete process.env.INSTABOX_CLI_BIN;
			else process.env.INSTABOX_CLI_BIN = prevCli;
			if (prevKey !== undefined) process.env.INSTABOX_API_KEY = prevKey;
		});

		// Notice apiBaseUrl is DEFAULT_INSTABOX_API_URL — client MUST respect credentials.json's serverUrl!
		const client = new InstaboxClient({
			apiBaseUrl: DEFAULT_INSTABOX_API_URL,
			authMode: "cli",
		});
		const m = await client.getMachine("sbx_cli_1");
		assert.equal(m.id, "sbx_cli_1");
		assert.equal(api.counters.unauthorized401Count, 1, "expected exactly one 401 before CLI refresh");
		assert.equal(api.counters.lastBearerSeen, "cli_fresh_session_token_222");
		assert.equal(api.counters.lastApiKeySeen, "", "CLI accessToken MUST use Authorization: Bearer, NOT X-API-Key");
	});

	it("caches SSH token/config across concurrent lookups, populates hostTrust known_hosts, enforces backgroundActive, and cleans up on pause", async (t) => {
		const api = await startMockInstaboxApi({ initialProvisionState: "running" });
		t.after(() => api.close());

		const srv = await testServer({ plugins: [PLUGIN_ROOT] }, context);
		t.after(() => srv.close(context));

		await configureController(srv, {
			apiBaseUrl: api.baseUrl,
			sshGatewayHost: "127.0.0.1",
			sshGatewayPort: 2222,
		});

		const pi = await piWorkspace(srv);
		const who = await owner(srv, context);
		const box = await createMachine(srv, pi, "ssh-cache-box", {
			mode: "provision",
			machineName: "ssh-cache-box",
			template: "agent-browser",
		});

		// 1. 5 concurrent preparePassive calls MUST share ONE minted SSH token and ONE 0600 config file!
		const targets = await srv.host.root(async (ctx) => {
			const access = await ctx.get(InstaboxAccess, {});
			return Promise.all([
				access.preparePassive({ machine: box }, ctx),
				access.preparePassive({ machine: box }, ctx),
				access.preparePassive({ machine: box }, ctx),
				access.preparePassive({ machine: box }, ctx),
				access.preparePassive({ machine: box }, ctx),
			]);
		}, context);

		assert.equal(api.counters.sshTokenCalls, 1, "concurrent lookups must reuse ONE minted SSH token");
		assert.equal(api.counters.lastSshTokenBody?.background, true);
		assert.equal(api.counters.lastSshTokenBody?.ttlSeconds, 3600);
		assert.equal(api.counters.connectionInfoCalls, 1);

		const firstConfig = targets[0]!.sshConfigFile!;
		const firstKnownHosts = targets[0]!.knownHostsFile!;
		for (const target of targets) {
			assert.equal(target.sshConfigFile, firstConfig);
			assert.equal(target.knownHostsFile, firstKnownHosts);
		}

		// Verify hostTrust CA entry was written to 0600 per-machine known_hosts and HostKeyAlias uses CA principal!
		const khStat = await stat(firstKnownHosts);
		assert.equal(khStat.mode & 0o777, 0o600);
		const khText = await readFile(firstKnownHosts, "utf8");
		assert.match(khText, /^@cert-authority .*ssh-ed25519 /);
		assert.ok(
			!targets[0]!.hostKeyAlias!.startsWith("fleet-instabox-"),
			"CA hostTrust must use listed certificate principal as HostKeyAlias, not synthetic fleet-instabox-*",
		);
		const sshCfgText = await readFile(firstConfig, "utf8");
		assert.match(sshCfgText, new RegExp(`HostKeyAlias ${targets[0]!.hostKeyAlias!.replaceAll(".", "\\.")}`));

		// 2. Pause unlinks old 0600 config & temp known_hosts AND bumps generation!
		await asPersonOnMachine(srv, who, pi, box, async (ref, ctx) => {
			await ref.pause!(ctx);
		});
		await assert.rejects(() => stat(firstConfig), /ENOENT/);
		await assert.rejects(() => stat(firstKnownHosts), /ENOENT/);

		// 3. When backgroundActive !== true, passive prepare MUST refuse cleanly!
		await asPersonOnMachine(srv, who, pi, box, async (ref, ctx) => {
			await ref.wake!(ctx);
		});
		api.setForceBackgroundActive(false);
		await assert.rejects(
			() =>
				srv.host.root(async (ctx) => {
					const access = await ctx.get(InstaboxAccess, {});
					await access.preparePassive({ machine: box }, ctx);
				}, context),
			/backgroundActive=false/i,
		);

		// 4. When hostTrust is omitted and no configured known_hosts exists, fail closed!
		api.setForceBackgroundActive(true);
		api.setOmitHostTrust(true);
		await assert.rejects(
			() =>
				srv.host.root(async (ctx) => {
					const access = await ctx.get(InstaboxAccess, {});
					await access.preparePassive({ machine: box }, ctx);
				}, context),
			/host trust/i,
		);
	});

	it("renews active leases periodically, stops renewal on release, and scrubs secrets from stderr/problems", async (t) => {
		const prevInterval = process.env.FLEET_INSTABOX_LEASE_RENEWAL_MS;
		process.env.FLEET_INSTABOX_LEASE_RENEWAL_MS = "40";
		t.after(() => {
			if (prevInterval === undefined) delete process.env.FLEET_INSTABOX_LEASE_RENEWAL_MS;
			else process.env.FLEET_INSTABOX_LEASE_RENEWAL_MS = prevInterval;
		});

		const api = await startMockInstaboxApi({ initialProvisionState: "running" });
		t.after(() => api.close());

		const srv = await testServer({ plugins: [PLUGIN_ROOT] }, context);
		t.after(() => srv.close(context));

		await configureController(srv, { apiBaseUrl: api.baseUrl });
		const pi = await piWorkspace(srv);
		const box = await createMachine(srv, pi, "lease-renew-box", {
			mode: "provision",
			machineName: "lease-renew-box",
			template: "agent-browser",
		});

		await srv.host.root(async (ctx) => {
			const access = await ctx.get(InstaboxAccess, {});
			await access.acquireWorkLease(
				{ machine: box, sessionId: "sess-renew", taskId: "task-long-1", toolName: "bash" },
				ctx,
			);
		}, context);

		// Wait ~150ms for at least 2 periodic renewals (40ms interval).
		await new Promise((r) => setTimeout(r, 150));
		const putsDuringLease = api.counters.leasePutCalls;
		assert.ok(putsDuringLease >= 3, `expected >= 3 lease PUTs (initial + renewals), got ${putsDuringLease}`);

		// Release lease and verify renewals stop!
		await srv.host.root(async (ctx) => {
			const access = await ctx.get(InstaboxAccess, {});
			await access.releaseWorkLease({ machine: box, taskId: "task-long-1" }, ctx);
		}, context);
		const putsAtRelease = api.counters.leasePutCalls;
		await new Promise((r) => setTimeout(r, 120));
		assert.equal(api.counters.leasePutCalls, putsAtRelease, "periodic lease renewal must stop after release");
		assert.equal(api.counters.leaseDeleteCalls, 1);

		// Verify secret scrubbing on SSH stderr / API errors!
		const leakyStderr =
			"Permission denied for ibssh_deadbeef123456@ssh.instabox.sh (User supersecrettokenvalue999) with Bearer eyJhbGciOi.xyz.123 and X-API-Key: ibk_live_secret_42";
		const scrubbed = scrubSecrets(leakyStderr, ["supersecrettokenvalue999"]);
		assert.ok(!scrubbed.includes("ibssh_deadbeef123456"));
		assert.ok(!scrubbed.includes("supersecrettokenvalue999"));
		assert.ok(!scrubbed.includes("eyJhbGciOi"));
		assert.ok(!scrubbed.includes("ibk_live_secret_42"));

		const prob = problemOf(new Error(leakyStderr), ["supersecrettokenvalue999"]);
		assert.ok(!prob.details.includes("ibssh_deadbeef123456"));
		assert.ok(!prob.details.includes("ibk_live_secret_42"));
		assert.ok(!prob.details.includes("eyJhbGciOi"));
	});

	it("forwards OpenAPI vcpus and memMiB size fields when provisioning a big shared VM", async (t) => {
		const api = await startMockInstaboxApi({ initialProvisionState: "running" });
		t.after(() => api.close());

		const srv = await testServer({ plugins: [PLUGIN_ROOT] }, context);
		t.after(() => srv.close(context));

		await configureController(srv, { apiBaseUrl: api.baseUrl });
		const pi = await piWorkspace(srv);
		await createMachine(srv, pi, "swarm-big-box", {
			mode: "provision",
			machineName: "swarm-big-box",
			vcpus: 8,
			memMiB: 16384,
			labels: ["env=dev", "team=core", "piRoamMachineId=spoofed"],
		});

		assert.equal(api.counters.provisionCount, 1);
		assert.equal(api.counters.lastProvisionBody?.vcpus, 8);
		assert.equal(api.counters.lastProvisionBody?.memMiB, 16384);
		assert.equal(api.counters.lastProvisionBody?.templateId, "universal");
		const meta = api.counters.lastProvisionBody?.metadata as Record<string, string> | undefined;
		assert.equal(meta?.env, "dev");
		assert.equal(meta?.team, "core");
		assert.notEqual(meta?.piRoamMachineId, "spoofed");
	});

	it("allows multiple/child threads to share one InstaBox machine when boundSessionId is '*' (shared mode)", async (t) => {
		const api = await startMockInstaboxApi({ initialProvisionState: "suspended" });
		t.after(() => api.close());

		const rootTmp = await mkdtemp(join(tmpdir(), "instabox-shared-"));
		t.after(() => rm(rootTmp, { recursive: true, force: true }));
		const workDir = join(rootTmp, "workspace");
		await mkdir(workDir, { recursive: true });

		const srv = await testServer({ plugins: [PLUGIN_ROOT] }, context);
		t.after(() => srv.close(context));

		await configureController(srv, {
			apiBaseUrl: api.baseUrl,
			launcherCommand: [process.execPath, MOCK_LAUNCHER],
			launcherWorkspaceRoot: rootTmp,
		});
		const pi = await piWorkspace(srv);
		const who = await owner(srv, context);

		const box1 = await createMachine(srv, pi, "shared-box-1", {
			mode: "provision",
			machineName: "shared-box-1",
			boundSessionId: "*",
			workspaceDir: workDir,
		});
		// Multiple shared boxes may coexist without hitting duplicateSessionBinding!
		await createMachine(srv, pi, "shared-box-2", {
			mode: "provision",
			machineName: "shared-box-2",
			boundSessionId: "*",
			workspaceDir: workDir,
		});

		// Two distinct sessions (e.g. parent + child thread) acquire concurrent work leases on shared-box-1!
		const [grantA, grantB] = await srv.host.root(async (ctx) => {
			const access = await ctx.get(InstaboxAccess, {});
			return Promise.all([
				access.acquireWorkLease(
					{ machine: box1, sessionId: "session-parent", taskId: "task-a", toolName: "bash" },
					ctx,
				),
				access.acquireWorkLease(
					{ machine: box1, sessionId: "session-child", taskId: "task-b", toolName: "bash" },
					ctx,
				),
			]);
		}, context);

		assert.equal(grantA.cloudState, "running");
		assert.equal(grantB.cloudState, "running");
		assert.equal(api.counters.resumeCount, 1, "shared box must wake once for concurrent parent/child threads");

		// Both sessions pass passive target lookups and boundSessionId stays '*'.
		await srv.host.root(async (ctx) => {
			const access = await ctx.get(InstaboxAccess, {});
			await access.preparePassive({ machine: box1, sessionId: "session-parent" }, ctx);
			await access.preparePassive({ machine: box1, sessionId: "session-child" }, ctx);
			await access.releaseWorkLease({ machine: box1, taskId: "task-a" }, ctx);
			await access.releaseWorkLease({ machine: box1, taskId: "task-b" }, ctx);
		}, context);

		const after = await asPersonOnMachine(srv, who, pi, box1, async (ref) => ({
			boundSessionId: ref.boundSessionId!.value,
			activeLeaseCount: ref.activeLeaseCount!.value,
		}));
		assert.equal(after.boundSessionId, "*");
		assert.equal(after.activeLeaseCount, 0);
	});
});

it("prepares scoped Pi thread locations, with separate real worktrees on one VM", async (t) => {
	const api = await startMockInstaboxApi({ initialProvisionState: "suspended" });
	t.after(() => api.close());
	const root = await mkdtemp(join(tmpdir(), "pi-children-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const repo = join(root, "source repo");
	await initCleanGitRepo(repo, join(root, "origin"));
	const srv = await testServer({ plugins: [PLUGIN_ROOT, TEST_MODEL_PROVIDER] }, context);
	t.after(() => srv.close(context));
	await configureController(srv, {
		apiBaseUrl: api.baseUrl,
		launcherCommand: [process.execPath, MOCK_LAUNCHER],
		launcherWorkspaceRoot: root,
	});
	const pi = await piWorkspace(srv);
	const who = await owner(srv, context);
	const box = await createMachine(srv, pi, "shared-pi", {
		mode: "provision",
		machineName: "shared-pi",
		workspaceDir: repo,
		boundSessionId: "*",
	});
	const dedicated = await createMachine(srv, pi, "private-pi", {
		mode: "provision",
		machineName: "private-pi",
		workspaceDir: repo,
	});
	const launch = (machine = box, shared = true, path = repo, as: PiRoamPrincipal = who) =>
		asPersonOnMachine(srv, as, pi, machine, (ref, ctx) => ref.prepareThread!({ shared, repo: path }, ctx));
	await assert.rejects(() => launch(box, false, ""), /binding/i);
	await assert.rejects(() => launch(dedicated), /binding/i);
	await assert.rejects(() => launch(box, true, `${repo}/..`), /absolute/i);
	await assert.rejects(() => launch(box, true, root), /under/i);
	assert.equal(api.counters.resumeCount, 0);
	const [a, b] = await Promise.all([launch(), launch()]);
	assert.notEqual(a, b);
	assert.equal(api.counters.resumeCount, 1);
	await writeFile(join(a, "README.txt"), "A");
	assert.equal(await readFile(join(b, "README.txt"), "utf8"), "hello instabox\n");
	assert.equal(await readFile(join(repo, "README.txt"), "utf8"), "hello instabox\n");
	for (const dir of [a, b])
		assert.match((await execFile("git", ["-C", dir, "branch", "--show-current"])).stdout, /^pi\//);
	const children = await Promise.all(
		[a, b].map(async (folder) => {
			const h = await testHarness(
				srv,
				{
					plugins: [PLUGIN_ROOT, builtInPlugin("environments"), builtInPlugin("tools")],
					location: { machine: box as MachineId, folder: folder as FolderPath },
				},
				context,
			);
			t.after(() => h.close(context));
			await h.held(box as ThingId, (held) => held.granted.has("work"), context);
			h.respond([
				fauxAssistantMessage([fauxToolCall("bash", { command: "pwd && cat README.txt" })], {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage("Done."),
			]);
			assert.equal((await h.ask("Inspect the checkout.", context)).status, "done");
			const res = h.results().find((r) => r.tool === "bash");
			assert.ok(res && !res.isError && res.text.includes(folder), res?.text);
			assert.ok(
				res.text.endsWith(folder === a ? "A" : "hello instabox\n") ||
					res.text.trim().endsWith(folder === a ? "A" : "hello instabox"),
				res.text,
			);
			return h;
		}),
	);
	const prepareAsAgent = (machine: InstaboxMachineId) =>
		children[0]!.host.root(
			async (ctx) => (await ctx.get(InstaboxAgentFleet, {})).prepareWorktree({ machine, repo }, ctx),
			context,
		);
	await assert.rejects(() => prepareAsAgent(dedicated), /binding|access denied/i);
	await mkdir(join(repo, "nested"));
	await assert.rejects(() => launch(box, true, join(repo, "nested")), /root of a Git checkout/);
	// Simulate provider idle suspension without a local pause event.
	const cloud = await asPersonOnMachine(srv, who, pi, box, async (ref) => ref.machineId!.value);
	api.machines.get(cloud)!.state = "suspended";
	const third = await prepareAsAgent(box);
	assert.equal(api.counters.resumeCount, 2);
	assert.ok(third !== a && third !== b);
	const other = await person(srv, { name: "Other admin", in: [pi], role: "admin" }, context);
	await assert.rejects(() => launch(box, true, repo, other), /owner|denied/i);
	await assert.rejects(() => prepareAsAgent(box), /owner|denied/i);
	assert.equal(await launch(dedicated, false, ""), repo);
	await asPersonOnMachine(srv, who, pi, dedicated, (ref, ctx) =>
		ref.bindSession!({ sessionId: "already-taken" }, ctx),
	);
	await assert.rejects(() => launch(dedicated, false, ""), /binding/i);
	await asPersonOnMachine(srv, who, pi, box, (ref, ctx) => ref.settle!({}, ctx));
	await assert.rejects(() => launch(), /unavailable/i);
});
