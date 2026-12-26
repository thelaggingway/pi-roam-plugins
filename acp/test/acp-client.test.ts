// Unit & supervisor tests for `acp`:
// - Pure ACP v1 negotiation (Antigravity + Mistral Vibe mock profiles, plus unsupported version rejection)
// - Real unauthenticated `initialize` handshakes against installed `agy` (1.6.1) and `vibe-acp` (3.2.7)
// - Streaming chunks, thinking, tool diffs, live permission (normal + interaction_* + concurrent),
//   elicitation (q1 + q1_other), unknown agent RPC `-32601`, `_session/retrying`, `-31001` rate limit,
//   cancel, crash mid-turn + resume, idle shutdown + resume, fork, secret redaction on stderr/errors,
//   oversized NDJSON line pre-dispatch rejection, safe `0700` dir handling, and headless login SIGKILL escalation.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { AcpClient } from "../acp/client.ts";
import {
	buildAcpSpawnSpec,
	canonicalizeProfileDir,
	ensureIsolatedProfileDir,
	isAntigravityAgentInfo,
	isAntigravityBinary,
	profileDirsOverlap,
} from "../acp/harness.ts";
import { redactSecrets } from "../acp/redact.ts";
import { LocalSpawnTransport } from "../acp/transport.ts";
import { type AcpProviderId, type AcpSessionState, emptyCapabilities, emptyUsageMetrics } from "../contract.ts";
import { emptyProviderInfo } from "../store.ts";
import { AcpSupervisor, type ProviderRuntimeConfig } from "../supervisor.ts";

const TEST_DIR = fileURLToPath(new URL("./", import.meta.url));
const MOCK_AGY = path.join(TEST_DIR, "mock-acp-agent.mjs");
const MOCK_VIBE = path.join(TEST_DIR, "mock-vibe-agent.mjs");

let scratchRoot: string;

beforeEach(() => {
	scratchRoot = mkdtempSync(path.join(tmpdir(), "acp-unit-"));
});

afterEach(() => {
	rmSync(scratchRoot, { recursive: true, force: true });
});

function makeProviderCfg(
	harness: "antigravity" | "mistral-vibe",
	binaryPath: string,
	apiKey?: string,
): ProviderRuntimeConfig {
	const profileDir = path.join(
		scratchRoot,
		`profile-${harness}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
	);
	mkdirSync(profileDir, { recursive: true, mode: 0o700 });
	return {
		thing: `prov-${harness}`,
		harness,
		binaryPath,
		profileDir,
		apiKey,
		info: {
			...emptyProviderInfo(),
			harness,
			binaryPath,
			profileDir,
			isAntigravity: harness === "antigravity",
		},
	};
}

function makeInitialSession(harness: "antigravity" | "mistral-vibe", folder: string): AcpSessionState {
	return {
		providerId: `prov-${harness}` as AcpProviderId,
		harness,
		folder,
		acpSessionId: "",
		status: "idle",
		retryMessage: "",
		error: "",
		model: "",
		thoughtLevel: "",
		mode: "",
		models: [],
		modes: [],
		configOptions: [],
		usage: emptyUsageMetrics(),
		capabilities: emptyCapabilities(),
		pendingPermission: null,
		pendingElicitation: null,
		transcript: [],
		updatedAt: Date.now(),
	};
}

describe("Harness, profile, redaction, and transport safety", () => {
	it("detects Antigravity binaries and agentInfo cleanly", () => {
		assert.equal(isAntigravityBinary("agy"), true);
		assert.equal(isAntigravityBinary("/usr/local/bin/agy"), true);
		assert.equal(isAntigravityBinary("/usr/local/bin/vibe-acp"), false);
		assert.equal(isAntigravityAgentInfo({ name: "Antigravity ACP Server" }), true);
		assert.equal(isAntigravityAgentInfo({ name: "@mistralai/mistral-vibe", title: "Mistral Vibe" }), false);
	});

	it("detects equal and nested canonical profileDir overlaps and avoids chmod on pre-existing dirs or $HOME", () => {
		const base = canonicalizeProfileDir(path.join(scratchRoot, "profiles", "p1"));
		const nested = canonicalizeProfileDir(path.join(scratchRoot, "profiles", "p1", "child"));
		const sibling = canonicalizeProfileDir(path.join(scratchRoot, "profiles", "p2"));
		assert.equal(profileDirsOverlap(base, base), true);
		assert.equal(profileDirsOverlap(base, nested), true);
		assert.equal(profileDirsOverlap(nested, base), true);
		assert.equal(profileDirsOverlap(base, sibling), false);

		// Refuses dangerous roots ($HOME and /).
		assert.throws(() => ensureIsolatedProfileDir(homedir()), /Refusing/);
		assert.throws(() => ensureIsolatedProfileDir("/"), /Refusing/);

		// Creates brand-new directory with 0700.
		const created = path.join(scratchRoot, "fresh-0700");
		ensureIsolatedProfileDir(created);
		assert.equal(statSync(created).mode & 0o777, 0o700);

		// Does NOT blindly chmod a pre-existing directory.
		const existing = path.join(scratchRoot, "preexisting-0755");
		mkdirSync(existing, { mode: 0o755 });
		chmodSync(existing, 0o755);
		ensureIsolatedProfileDir(existing);
		assert.equal(statSync(existing).mode & 0o777, 0o755);
	});

	it("redacts Bearer tokens, API keys, JSON secret fields, query params, and OAuth URLs", () => {
		const raw =
			'Authorization: Bearer eyJabc.def.ghi sk-mistral-123456789 AIzaSyAbCdEfGhIjKlMnOpQrSt ibk_secret123456 {"api_key":"topsecret"} https://accounts.google.com/oauth?code=MYCODE&token=MYTOK';
		const scrubbed = redactSecrets(raw);
		assert.equal(scrubbed.includes("eyJabc"), false);
		assert.equal(scrubbed.includes("sk-mistral-123456789"), false);
		assert.equal(scrubbed.includes("AIzaSy"), false);
		assert.equal(scrubbed.includes("ibk_secret"), false);
		assert.equal(scrubbed.includes("topsecret"), false);
		assert.equal(scrubbed.includes("MYCODE"), false);
		assert.equal(scrubbed.includes("MYTOK"), false);
	});

	it("rejects oversized NDJSON lines BEFORE dispatching to onLine and rejects unsupported protocolVersion", async () => {
		const profileDir = path.join(scratchRoot, "oversize-test");
		mkdirSync(profileDir, { recursive: true, mode: 0o700 });
		const spec = buildAcpSpawnSpec({ harness: "antigravity", binaryPath: MOCK_AGY, profileDir });

		// 1. Oversized line rejected pre-dispatch!
		const dispatched: string[] = [];
		const transport = new LocalSpawnTransport({ ...spec, cwd: profileDir, maxLineBytes: 4096 });
		transport.onLine((line) => dispatched.push(line));
		const client = new AcpClient(transport);
		try {
			await client.initialize({ name: "acp-test", version: "0.1.0" });
			const opened = await client.newSession(profileDir);
			await assert.rejects(client.prompt(opened.sessionId, "OVERSIZED_LINE"), /exceeded limit|closed|exited/i);
			assert.equal(
				dispatched.some((l) => l.length > 4096),
				false,
				"Oversized line must never be dispatched to onLine",
			);
		} finally {
			await client.close();
		}

		// 2. Unsupported ACP protocolVersion (e.g. v2 or v99) rejected cleanly!
		const badClient = new AcpClient(
			new LocalSpawnTransport({
				...spec,
				cwd: profileDir,
				env: { ...spec.env, MOCK_ACP_PROTOCOL_VERSION: "99" },
			}),
		);
		try {
			await assert.rejects(
				badClient.initialize({ name: "acp-test", version: "0.1.0" }),
				/Unsupported ACP protocolVersion: 99/,
			);
		} finally {
			await badClient.close();
		}
	});
});

describe("AcpSupervisor with Antigravity (ACP v1) mock profile", () => {
	it("preserves a completed reply when the sender's stats bridge was released during permission review", async () => {
		let persisted = makeInitialSession("antigravity", scratchRoot);
		const supervisor = new AcpSupervisor({
			saveSession: async (_id, state) => {
				persisted = state;
			},
		});
		try {
			let attempts = 0;
			const turn = supervisor.prompt(
				"released",
				makeProviderCfg("antigravity", MOCK_AGY),
				persisted,
				"ASK_PERMISSION",
				undefined,
				async () => {
					attempts++;
					throw new Error("acp.host-bridge: released");
				},
			);
			await waitFor(() => !!persisted.pendingPermission);
			await supervisor.respondPermission("released", persisted.pendingPermission!.requestId, {
				outcome: "selected",
				optionId: "allow_once",
			});
			const result = await turn;
			assert.equal(attempts, 1);
			for (const state of [persisted, result]) {
				assert.equal(state.status, "idle");
				assert.equal(state.error, "");
				assert.equal(state.transcript.at(-1)?.status, "done");
				assert.ok(state.transcript.at(-1)?.text);
			}
		} finally {
			await supervisor.closeAll();
		}
	});
	it("probes provider, streams thinking/tool diffs, handles permission, interaction_*, elicitation, concurrent permissions, unknown RPC -32601, and fork", async () => {
		let latestState: AcpSessionState = makeInitialSession("antigravity", scratchRoot);
		const supervisor = new AcpSupervisor({
			saveSession: async (_thing, state) => {
				latestState = state;
			},
		});

		try {
			const provider = makeProviderCfg("antigravity", MOCK_AGY);
			const probed = await supervisor.probeProvider(provider);
			assert.equal(probed.capabilities.protocolVersion, 1);
			assert.equal(probed.isAntigravity, true);
			assert.equal(probed.auth.status, "authenticated");
			assert.ok(probed.models.some((m) => m.id === "gemini-3-pro"));
			assert.ok(probed.configOptions.some((o) => o.category === "thought_level"));

			// Switch model, thought_level, mode.
			latestState = await supervisor.setModel("sess-1", provider, latestState, "claude-sonnet-4-5");
			latestState = await supervisor.setOption("sess-1", provider, latestState, "thought_level", "high");
			latestState = await supervisor.setMode("sess-1", provider, latestState, "plan");
			assert.equal(latestState.model, "claude-sonnet-4-5");
			assert.equal(latestState.thoughtLevel, "high");
			assert.equal(latestState.mode, "plan");

			// Fork session when advertised.
			const forked = await supervisor.fork("sess-1", provider, latestState);
			assert.ok(forked.acpSessionId.startsWith("mock-antigravity-sess-"));

			// Prompt triggering unknown RPC (-32601) + permission approval.
			const promptPromise = supervisor.prompt("sess-1", provider, latestState, "UNKNOWN_RPC ASK_PERMISSION");
			await waitFor(() => latestState.pendingPermission !== null);
			const permReq = latestState.pendingPermission!;
			assert.equal(latestState.status, "waiting_permission");
			assert.equal(permReq.isInteraction, false);

			await supervisor.respondPermission("sess-1", permReq.requestId, {
				outcome: "selected",
				optionId: "allow_once",
			});
			latestState = await promptPromise;
			assert.equal(latestState.status, "idle");
			const turn = latestState.transcript[latestState.transcript.length - 1]!;
			assert.match(turn.text, /UNKNOWN_RPC_CODE=-32601/);
			assert.match(turn.text, /PERM=selected:allow_once/);
			assert.match(turn.text, /model=claude-sonnet-4-5 thought=high mode=plan/);
			assert.ok(turn.thought.includes("Planning with claude-sonnet-4-5"));
			assert.equal(turn.tools.length, 1);
			assert.equal(turn.tools[0]!.diffs[0]!.path, "hello.ts");
			assert.equal(latestState.usage.inputTokens, 1200);
			assert.equal(latestState.usage.outputTokens, 650);
			assert.equal(latestState.usage.cachedTokens, 300);
			assert.equal(latestState.usage.contextUsed, 1850);
			assert.equal(latestState.usage.costUsd, 0.0042);

			// Concurrent permission requests: neither overwrites the other!
			const concPromise = supervisor.prompt("sess-1", provider, latestState, "CONCURRENT_PERMISSIONS");
			await waitFor(() => latestState.pendingPermission !== null);
			const firstReq = latestState.pendingPermission!;
			assert.equal(firstReq.title, "Concurrent Action 1");
			await supervisor.respondPermission("sess-1", firstReq.requestId, {
				outcome: "selected",
				optionId: "allow_1",
			});
			// Second queued permission immediately surfaces without hanging!
			await waitFor(
				() =>
					latestState.pendingPermission !== null && latestState.pendingPermission.requestId !== firstReq.requestId,
			);
			const secondReq = latestState.pendingPermission!;
			assert.equal(secondReq.title, "Concurrent Action 2");
			await supervisor.respondPermission("sess-1", secondReq.requestId, {
				outcome: "selected",
				optionId: "allow_2",
			});
			latestState = await concPromise;
			assert.match(latestState.transcript[latestState.transcript.length - 1]!.text, /PERM1=allow_1 PERM2=allow_2/);

			// Interaction_* question permission prompt.
			const interPromise = supervisor.prompt("sess-1", provider, latestState, "ASK_INTERACTION");
			await waitFor(() => latestState.pendingPermission !== null);
			assert.equal(latestState.pendingPermission!.isInteraction, true);
			await supervisor.respondPermission("sess-1", latestState.pendingPermission!.requestId, {
				outcome: "selected",
				optionId: "interaction_node",
				answer: "prefer node:test",
			});
			latestState = await interPromise;
			assert.match(
				latestState.transcript[latestState.transcript.length - 1]!.text,
				/INTERACTION=interaction_node:prefer node:test/,
			);

			// Elicitation q1 + q1_other round trip.
			const elicitPromise = supervisor.prompt("sess-1", provider, latestState, "ASK_ELICITATION");
			await waitFor(() => latestState.pendingElicitation !== null);
			assert.equal(latestState.status, "waiting_elicitation");
			assert.equal(latestState.pendingElicitation!.fields[0]!.name, "q1");
			assert.equal(latestState.pendingElicitation!.fields[0]!.allowOther, true);
			await supervisor.respondElicitation("sess-1", latestState.pendingElicitation!.requestId, {
				action: "accept",
				content: { q1: "other", q1_other: "canary-eu" },
			});
			latestState = await elicitPromise;
			assert.match(
				latestState.transcript[latestState.transcript.length - 1]!.text,
				/ELICIT=accept:\{"q1":"other","q1_other":"canary-eu"\}/,
			);
		} finally {
			await supervisor.closeAll();
		}
	});

	it("redacts secrets from stderr on crash, cancels pending permission, and recovers via session/resume", async () => {
		let latestState: AcpSessionState = makeInitialSession("antigravity", scratchRoot);
		const supervisor = new AcpSupervisor(
			{
				saveSession: async (_thing, state) => {
					latestState = state;
				},
			},
			{ idleMs: 250 },
		);

		try {
			const provider = makeProviderCfg("antigravity", MOCK_AGY);

			// Cancel while waiting on permission.
			const hangPromise = supervisor.prompt("sess-c", provider, latestState, "HANG_FOR_CANCEL");
			await waitFor(() => latestState.pendingPermission !== null);
			await supervisor.cancel("sess-c", latestState);
			latestState = await hangPromise;
			assert.equal(latestState.pendingPermission, null);
			assert.equal(latestState.status, "idle");
			const originalAcpId = latestState.acpSessionId;
			assert.ok(originalAcpId.length > 0);

			// Idle shutdown closes subprocess cleanly.
			await waitFor(() => !supervisor.hasActiveProcess("sess-c"), 2000);
			assert.equal(supervisor.hasActiveProcess("sess-c"), false);

			// Next prompt reconnects via session/resume!
			latestState = await supervisor.prompt("sess-c", provider, latestState, "after-idle");
			assert.equal(latestState.acpSessionId, originalAcpId);
			assert.match(latestState.transcript[latestState.transcript.length - 1]!.text, /RESUMED_VIA=session\/resume/);

			// Crash mid-turn with sensitive stderr -> error must be redacted!
			latestState = await supervisor.prompt("sess-c", provider, latestState, "CRASH_WITH_SECRET");
			assert.equal(latestState.status, "error");
			assert.equal(latestState.error.includes("superSecretToken999"), false);
			assert.equal(latestState.error.includes("sk-live-secret123456789"), false);
			assert.equal(latestState.error.includes("AIzaSyDummySecretKey"), false);
			assert.equal(latestState.error.includes("ibk_secret999888777"), false);
			assert.equal(latestState.error.includes("SECRET_OAUTH_CODE"), false);
			assert.equal(latestState.error.includes("json-secret-val"), false);
			assert.match(latestState.error, /\[REDACTED\]/);
			assert.equal(latestState.pendingPermission, null);

			latestState = await supervisor.prompt("sess-c", provider, latestState, "after-crash");
			assert.equal(latestState.status, "idle");
			assert.equal(latestState.acpSessionId, originalAcpId);
			assert.match(latestState.transcript[latestState.transcript.length - 1]!.text, /RESUMED_VIA=session\/resume/);
		} finally {
			await supervisor.closeAll();
		}
	});

	it("keeps headless login URL ephemeral in memory and escalates stopLogin SIGTERM -> SIGKILL", async () => {
		const persistedAuths: unknown[] = [];
		const supervisor = new AcpSupervisor({
			saveSession: async () => {},
			saveProviderAuth: async (_thing, auth) => {
				persistedAuths.push(auth);
			},
		});
		try {
			const provider = makeProviderCfg("antigravity", MOCK_AGY);
			const started = await supervisor.startLogin(provider);
			assert.equal(started.status, "in_progress");
			assert.equal(started.loginUrl, "https://accounts.google.example/o/oauth2/auth?mock=1");

			// Ephemeral challenge retrievable from memory, but NEVER persisted in saveProviderAuth!
			const challenge = supervisor.getLoginChallenge(provider.thing, provider.info.auth);
			assert.equal(challenge.loginUrl, "https://accounts.google.example/o/oauth2/auth?mock=1");
			assert.equal(JSON.stringify(persistedAuths).includes("oauth2"), false);

			const completed = await supervisor.completeLogin(provider.thing, "mock-oauth-code-123");
			assert.equal(completed.status, "authenticated");

			// Verify stopLogin escalates to SIGKILL when child ignores SIGTERM.
			process.env.MOCK_IGNORE_SIGTERM = "1";
			try {
				await supervisor.startLogin(provider);
				await supervisor.stopLogin(provider.thing);
			} finally {
				delete process.env.MOCK_IGNORE_SIGTERM;
			}
		} finally {
			await supervisor.closeAll();
		}
	});
});

describe("AcpSupervisor with Mistral Vibe (ACP v1) mock profile", () => {
	it("applies a Mistral model and its actual thinking option before sending a turn", async () => {
		const supervisor = new AcpSupervisor({ saveSession: async () => {} });
		try {
			const provider = makeProviderCfg("mistral-vibe", MOCK_VIBE);
			let state = await supervisor.setModel(
				"vibe-preset",
				provider,
				makeInitialSession("mistral-vibe", scratchRoot),
				"mistral-large-3",
			);
			const option = state.configOptions.find((c) => c.category === "thought_level");
			assert.equal(option?.id, "thinking");
			for (const level of ["high", "off"]) {
				state = await supervisor.setOption("vibe-preset", provider, state, option.id, level);
				state = await supervisor.prompt("vibe-preset", provider, state, "verify preset");
				assert.equal(state.status, "idle");
				assert.ok(state.transcript.at(-1)?.text.includes(`model=mistral-large-3 thought=${level} `));
			}
		} finally {
			await supervisor.closeAll();
		}
	});
	it("accepts v1 handshake, legacy thinking category, _session/retrying, -31001 rate limit, API key injection, and usage metrics", async () => {
		let latestState: AcpSessionState = makeInitialSession("mistral-vibe", scratchRoot);
		const retryMessages: string[] = [];
		const supervisor = new AcpSupervisor({
			saveSession: async (_thing, state) => {
				latestState = state;
				if (state.retryMessage) retryMessages.push(state.retryMessage);
			},
		});

		try {
			const provider = makeProviderCfg("mistral-vibe", MOCK_VIBE, "sk-test-mistral-secret");
			const probed = await supervisor.probeProvider(provider);
			assert.equal(probed.capabilities.protocolVersion, 1);
			assert.equal(probed.isAntigravity, false);
			assert.ok(probed.configOptions.some((o) => o.id === "thinking" && o.category === "thought_level"));
			assert.deepEqual(probed.models[0]?.thoughtLevels, ["off", "low", "high"]);

			latestState = await supervisor.setOption("sess-v", provider, latestState, "thought_level", "high");
			assert.equal(latestState.thoughtLevel, "high");

			latestState = await supervisor.prompt("sess-v", provider, latestState, "RETRY_AND_OK CHECK_API_KEY");
			assert.equal(latestState.status, "idle");
			assert.ok(retryMessages.some((m) => m.includes("Upstream 503")));
			assert.match(latestState.transcript[latestState.transcript.length - 1]!.text, /API_KEY_PRESENT=true/);
			assert.equal(latestState.usage.tokensPerSecond, 64.5);
			assert.equal(latestState.usage.durationMs, 1400);

			latestState = await supervisor.prompt("sess-v", provider, latestState, "RATE_LIMIT");
			assert.equal(latestState.status, "error");
			assert.match(latestState.error, /Rate limited.*-31001/);
		} finally {
			await supervisor.closeAll();
		}
	});
});

describe("Real CLI unauthenticated initialize handshakes", () => {
	it("installed agy uses the isolated login data directory even with Local tools HOME", async (t) => {
		const binaryPath = path.join(homedir(), ".local/bin/agy");
		if (!existsSync(binaryPath)) return t.skip("Optional agy fixture absent");
		const profileDir = path.join(scratchRoot, "profile");
		const host = path.join(scratchRoot, "fixture-home");
		for (const dir of [profileDir, host]) mkdirSync(dir, { mode: 0o700 });
		for (const trustedLocal of [false, true]) {
			const spec = buildAcpSpawnSpec({ harness: "antigravity", binaryPath, profileDir, trustedLocal });
			// Empty disposable homes only. Do not access live credentials or send a model prompt.
			if (trustedLocal) spec.env.HOME = host;
			for (const key of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME"]) delete spec.env[key];
			const client = new AcpClient(new LocalSpawnTransport({ ...spec, cwd: host }));
			try {
				await client.initialize({ name: "acp-test", version: "0.1.0" });
				await assert.rejects(client.newSession(host), /Authentication required/i);
			} finally {
				await client.close();
			}
			assert.ok(existsSync(path.join(profileDir, ".gemini/antigravity-cli")));
			assert.ok(!existsSync(path.join(profileDir, "antigravity-cli")));
			assert.ok(!existsSync(path.join(host, ".gemini/antigravity-cli")));
		}
	});
	it("completes unauthenticated ACP v1 initialize against installed agy (1.6.1)", async (t) => {
		const agyBin = "/data/home/.local/bin/agy";
		if (!existsSync(agyBin)) return t.skip("Optional fixture installation absent");
		const profileDir = path.join(scratchRoot, "real-agy-probe");
		mkdirSync(profileDir, { recursive: true, mode: 0o700 });
		const spec = buildAcpSpawnSpec({ harness: "antigravity", binaryPath: agyBin, profileDir });
		const client = new AcpClient(new LocalSpawnTransport({ ...spec, cwd: profileDir }));
		try {
			const init = await client.initialize({ name: "acp-test", version: "0.1.0" });
			assert.equal(init.protocolVersion, 1);
			assert.match(init.agentInfo.name, /Antigravity/i);
			assert.ok(init.agentInfo.version.length > 0);
			assert.equal(init.capabilities.resumeSession, true);
			assert.equal(init.capabilities.forkSession, true);
		} finally {
			await client.close();
		}
	});

	it("completes unauthenticated ACP v1 initialize against installed vibe-acp (3.2.7)", async (t) => {
		const vibeBin = "/data/home/.local/bin/vibe-acp";
		if (!existsSync(vibeBin)) return t.skip("Optional fixture installation absent");
		const profileDir = path.join(scratchRoot, "real-vibe-probe");
		mkdirSync(profileDir, { recursive: true, mode: 0o700 });
		const spec = buildAcpSpawnSpec({ harness: "mistral-vibe", binaryPath: vibeBin, profileDir });
		const client = new AcpClient(new LocalSpawnTransport({ ...spec, cwd: profileDir }));
		try {
			const init = await client.initialize({ name: "acp-test", version: "0.1.0" });
			assert.equal(init.protocolVersion, 1);
			assert.match(`${init.agentInfo.name} ${init.agentInfo.title ?? ""}`, /mistral/i);
			assert.ok(init.agentInfo.version.length > 0);
			assert.equal(init.capabilities.resumeSession, true);
		} finally {
			await client.close();
		}
	});
});

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (predicate()) return;
		await new Promise((r) => setTimeout(r, 25));
	}
	throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}
