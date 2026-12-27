// Runtime supervisor for live ACP subprocesses, streaming chunk batching, idle shutdown,
// crash mid-turn recovery, reconnect via `session/resume`, concurrent permission/elicitation
// maps, secret-redacted diagnostics, and ephemeral in-memory headless login challenges.

import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { uuidv7 } from "@earendil-works/pi-roam/v1";
import {
	AcpClient,
	type AcpElicitationAnswer,
	type AcpNormalizedUpdate,
	type AcpPermissionAnswer,
	AcpRpcError,
	findThoughtLevel,
} from "./acp/client.ts";
import {
	buildAcpSpawnSpec,
	buildLoginSpec,
	ensureIsolatedProfileDir,
	isAntigravityAgentInfo,
	isAntigravityBinary,
	parseLoginOutputLine,
} from "./acp/harness.ts";
import { redactSecrets } from "./acp/redact.ts";
import { type AcpTransport, LocalSpawnTransport } from "./acp/transport.ts";
import type {
	AcpAuthSummary,
	AcpHarness,
	AcpImage,
	AcpLoginChallenge,
	AcpPendingElicitation,
	AcpPendingPermission,
	AcpProviderInfo,
	AcpSessionState,
	AcpToolCallItem,
	AcpTranscriptItem,
} from "./contract.ts";

const DEFAULT_IDLE_MS = 10 * 60 * 1000;
const CHUNK_BATCH_MS = 40;
const LOGIN_KILL_GRACE_MS = 1000;

export type ProviderRuntimeConfig = {
	readonly thing: string;
	readonly harness: AcpHarness;
	readonly binaryPath: string;
	readonly profileDir: string;
	readonly info: AcpProviderInfo;
	readonly mcpServers?: import("./proposal-mcp.server.ts").ProposalMcpServerConfig[];
	readonly apiKey?: string | undefined;
	readonly githubToken?: string;
	readonly local?: { bin?: string; roamSocket?: string; check: () => void; grantId?: string; binding?: string };
};

export type DetectedAgentCallback = (
	providerThing: string,
	detected: { readonly isAntigravity: boolean; readonly detectedAgentName: string; readonly detectedVersion: string },
) => Promise<void>;

export type AssertAuthorizedCallback = (
	detectedAntigravity: boolean,
	agentInfo: { readonly name: string; readonly version: string },
) => Promise<void>;

export type AcpCompletedTurnMetrics = {
	readonly thing: string;
	readonly turnId: string;
	readonly harness: AcpHarness;
	readonly model: string;
	readonly thinking: string;
	readonly at: number;
	readonly inputTokens: number;
	readonly outputTokens: number;
	readonly cachedTokens: number;
	readonly costUsd: number;
	readonly durationMs: number;
	readonly ttftMs: number;
	readonly contextUsed: number;
	readonly contextSize: number;
	readonly stopReason: string;
	readonly toolCalls: number;
};

export type SupervisorCallbacks = {
	readonly saveSession: (thing: string, state: AcpSessionState) => Promise<void>;
	readonly saveProviderAuth?: (thing: string, auth: AcpAuthSummary) => Promise<void>;
	readonly saveProviderDetected?: DetectedAgentCallback;
	readonly recordTurnStats?: (metrics: AcpCompletedTurnMetrics) => Promise<void>;
};

export type TransportFactory = (spec: {
	readonly command: string;
	readonly args: readonly string[];
	readonly cwd: string;
	readonly env: Record<string, string>;
}) => AcpTransport;

type PendingResolver<T> = {
	readonly requestId: string;
	readonly resolve: (value: T) => void;
};

// Scrub accidental credential echoes from assembled updates before storage and RPC returns.
// Do not modify the in-progress accumulator: a token can span multiple stream chunks.
function visibleState(active: ActiveSession): AcpSessionState {
	if (active.local)
		return JSON.parse(JSON.stringify(active.state), (_key, value) =>
			typeof value === "string" ? redactSecrets(value) : value,
		);
	if (!active.github) return active.state;
	return JSON.parse(JSON.stringify(active.state).replace(/github_pat_[a-zA-Z0-9_]*/g, "[REDACTED]"));
}

type ActiveSession = {
	readonly github: boolean;
	readonly local: boolean;
	readonly localGrantId?: string;
	readonly localBinding?: string;
	readonly thing: string;
	readonly client: AcpClient;
	acpSessionId: string;
	state: AcpSessionState;
	activeTurnId: string | null;
	turnStartedAt: number;
	turnFirstTokenAt: number | null;
	turnStartInputTokens: number;
	turnStartOutputTokens: number;
	turnStartCachedTokens: number;
	turnStartCostUsd: number;
	turnReportedTps: number;
	running: boolean;
	readonly pendingPermissions: Map<string, PendingResolver<AcpPermissionAnswer>>;
	readonly pendingPermissionQueue: AcpPendingPermission[];
	readonly pendingElicitations: Map<string, PendingResolver<AcpElicitationAnswer>>;
	readonly pendingElicitationQueue: AcpPendingElicitation[];
	flushTimer: ReturnType<typeof setTimeout> | null;
	idleTimer: ReturnType<typeof setTimeout> | null;
	saveChain: Promise<void>;
};

type ActiveLogin =
	| {
			readonly kind: "cli";
			readonly child: ChildProcessWithoutNullStreams;
			challenge: AcpLoginChallenge;
			closed: boolean;
	  }
	| {
			readonly kind: "acp-delegated";
			readonly client: AcpClient;
			readonly attemptId: string;
			readonly completion: Promise<AcpAuthSummary>;
			challenge: AcpLoginChallenge;
			closed: boolean;
	  };

/** Strips sensitive `loginUrl` and `userCode` before persisting viewer-readable `AcpAuthSummary`. */
function toSafeAuthSummary(challenge: AcpLoginChallenge, hasApiKey: boolean): AcpAuthSummary {
	return {
		status: challenge.status,
		method: challenge.method,
		detail: redactSecrets(challenge.detail),
		hasApiKey,
		updatedAt: challenge.updatedAt,
	};
}

/**
 * Supervises ACP session subprocesses and provider probe/login lifecycles.
 * Pure Node/ACP runtime with injected persistence callbacks so it is directly unit-testable.
 */
export class AcpSupervisor {
	readonly #callbacks: SupervisorCallbacks;
	readonly #idleMs: number;
	readonly #rpcTimeoutMs: number;
	readonly #transportFactory: TransportFactory;
	readonly #sessions = new Map<string, ActiveSession>();
	readonly #logins = new Map<string, ActiveLogin>();

	constructor(
		callbacks: SupervisorCallbacks,
		options?: {
			readonly idleMs?: number;
			readonly rpcTimeoutMs?: number;
			readonly transportFactory?: TransportFactory;
		},
	) {
		this.#callbacks = callbacks;
		const envIdle = Number(process.env.ACP_IDLE_MS ?? process.env.YASH_ACP_IDLE_MS);
		this.#idleMs = options?.idleMs ?? (Number.isFinite(envIdle) && envIdle > 0 ? envIdle : DEFAULT_IDLE_MS);
		this.#rpcTimeoutMs = options?.rpcTimeoutMs ?? 20_000;
		this.#transportFactory = options?.transportFactory ?? ((spec) => new LocalSpawnTransport(spec));
	}

	/** Returns true when a live subprocess is currently attached to `sessionThing`. */
	hasActiveProcess(sessionThing: string): boolean {
		const active = this.#sessions.get(sessionThing);
		return active !== undefined && !active.client.closed;
	}

	/**
	 * Probes an ACP provider binary: runs ACP v1 `initialize`, detects Antigravity identity,
	 * enforces authorization BEFORE calling `session/new`, and discovers models/modes/configOptions.
	 */
	async probeProvider(
		provider: ProviderRuntimeConfig,
		assertAuthorized?: AssertAuthorizedCallback,
	): Promise<AcpProviderInfo> {
		const profileDir = ensureIsolatedProfileDir(provider.profileDir);
		const spec = buildAcpSpawnSpec({
			harness: provider.harness,
			binaryPath: provider.binaryPath,
			profileDir,
			apiKey: provider.apiKey,
		});
		const transport = this.#transportFactory({
			...spec,
			cwd: profileDir,
		});
		const client = new AcpClient(transport, {}, { rpcTimeoutMs: this.#rpcTimeoutMs });

		const now = Date.now();
		try {
			const init = await client.initialize({ name: "acp", version: "0.1.0" });
			const isAntigravity =
				provider.harness === "antigravity" ||
				provider.info.isAntigravity ||
				isAntigravityBinary(provider.binaryPath) ||
				isAntigravityAgentInfo(init.agentInfo);

			if (isAntigravity && !provider.info.isAntigravity) {
				await this.#callbacks.saveProviderDetected?.(provider.thing, {
					isAntigravity: true,
					detectedAgentName: init.agentInfo.title ?? init.agentInfo.name,
					detectedVersion: init.agentInfo.version,
				});
			}

			// Enforce caller authorization immediately after initialize and BEFORE session/new!
			await assertAuthorized?.(isAntigravity, init.agentInfo);

			let models = provider.info.models;
			let modes = provider.info.modes;
			let configOptions = provider.info.configOptions;
			let authStatus: AcpAuthSummary["status"] = provider.info.auth.status;
			let authDetail = provider.info.auth.detail;
			const authMethod = provider.info.auth.method || init.authMethods[0]?.id || "";

			try {
				const opened = await client.newSession(profileDir);
				models = opened.models;
				modes = opened.modes;
				configOptions = opened.configOptions;
				authStatus = "authenticated";
				authDetail = `Ready (${init.agentInfo.title ?? init.agentInfo.name} ${init.agentInfo.version}, ACP v${init.protocolVersion})`;
			} catch (err) {
				const msg = redactSecrets(err instanceof Error ? err.message : String(err));
				if (/auth|login|sign.?in|unauthenticated|api.?key|credential|401|403/i.test(msg)) {
					authStatus = "unauthenticated";
					authDetail = msg;
				} else {
					authStatus = provider.apiKey ? "authenticated" : "unauthenticated";
					authDetail = msg;
				}
			}

			return {
				...provider.info,
				detectedAgentName: init.agentInfo.title ?? init.agentInfo.name,
				detectedVersion: init.agentInfo.version,
				isAntigravity,
				capabilities: init.capabilities,
				models,
				modes,
				configOptions,
				auth: {
					...provider.info.auth,
					status: authStatus,
					method: authMethod,
					detail: redactSecrets(authDetail),
					hasApiKey: Boolean(provider.apiKey || provider.info.auth.hasApiKey),
					updatedAt: now,
				},
				updatedAt: now,
			};
		} finally {
			await client.close();
		}
	}

	/**
	 * Returns the active ephemeral login challenge from server memory (never read from SQLite).
	 */
	getLoginChallenge(providerThing: string, fallbackAuth: AcpAuthSummary): AcpLoginChallenge {
		const active = this.#logins.get(providerThing);
		if (active) {
			return active.challenge;
		}
		return {
			status: fallbackAuth.status,
			method: fallbackAuth.method,
			detail: fallbackAuth.detail,
			loginUrl: "",
			userCode: "",
			updatedAt: fallbackAuth.updatedAt,
		};
	}

	/**
	 * Starts a headless login flow:
	 * - `mistral-vibe`: uses official ACP `browser-auth-delegated` (device/OIDC URL + user code, auto-completing in background).
	 * - `antigravity`: spawns `agy acp --login` and captures the stdout OAuth link.
	 * Live auth URLs / device codes stay strictly in ephemeral server memory (never written to SQLite).
	 */
	async startLogin(provider: ProviderRuntimeConfig, methodOverride?: string): Promise<AcpLoginChallenge> {
		await this.stopLogin(provider.thing);
		const profileDir = ensureIsolatedProfileDir(provider.profileDir);
		const now = Date.now();

		if (provider.harness === "mistral-vibe") {
			return await this.#startDelegatedVibeLogin(provider, profileDir, methodOverride);
		}

		const loginSpec = buildLoginSpec({
			harness: provider.harness,
			binaryPath: provider.binaryPath,
			profileDir,
		});
		if (!loginSpec) {
			return {
				status: "error",
				method: provider.info.auth.method,
				detail:
					"Custom ACP providers do not have a built-in headless login flow; configure an API key or authenticate the binary directly.",
				loginUrl: "",
				userCode: "",
				updatedAt: now,
			};
		}

		const child = spawn(loginSpec.command, [...loginSpec.args], {
			cwd: profileDir,
			env: loginSpec.env,
			detached: true,
			shell: false,
			stdio: ["pipe", "pipe", "pipe"],
		});

		const active: ActiveLogin = {
			kind: "cli",
			child,
			closed: false,
			challenge: {
				status: "in_progress",
				method: methodOverride || "oauth-personal",
				detail: "Waiting for authentication link from CLI...",
				loginUrl: "",
				userCode: "",
				updatedAt: now,
			},
		};
		this.#logins.set(provider.thing, active);

		let resolvedInitial = false;
		const waitForUrl = new Promise<AcpLoginChallenge>((resolve) => {
			const finishInitial = () => {
				if (resolvedInitial) return;
				resolvedInitial = true;
				clearTimeout(timer);
				resolve(active.challenge);
			};

			const handleChunk = (chunk: Buffer) => {
				const lines = chunk.toString("utf8").split(/\r?\n/);
				for (const line of lines) {
					if (!line.trim()) continue;
					const parsed = parseLoginOutputLine(line, loginSpec.urlPrefix);
					if (parsed.loginUrl || parsed.userCode) {
						active.challenge = {
							...active.challenge,
							status: "in_progress",
							loginUrl: parsed.loginUrl ?? active.challenge.loginUrl,
							userCode: parsed.userCode ?? active.challenge.userCode,
							detail: parsed.loginUrl
								? "Sign-in challenge active (available to provider owner)."
								: active.challenge.detail,
							updatedAt: Date.now(),
						};
						// Persist ONLY non-sensitive status to SQLite (zero loginUrl/userCode!).
						void this.#callbacks.saveProviderAuth?.(
							provider.thing,
							toSafeAuthSummary(active.challenge, provider.info.auth.hasApiKey),
						);
						if (active.challenge.loginUrl) finishInitial();
					}
				}
			};

			child.stdout.on("data", handleChunk);
			child.stderr.on("data", handleChunk);
			child.on("error", (err) => {
				active.closed = true;
				active.challenge = {
					...active.challenge,
					status: "error",
					detail: redactSecrets(`Failed to launch login CLI: ${err.message}`),
					loginUrl: "",
					userCode: "",
					updatedAt: Date.now(),
				};
				this.#logins.delete(provider.thing);
				void this.#callbacks.saveProviderAuth?.(
					provider.thing,
					toSafeAuthSummary(active.challenge, provider.info.auth.hasApiKey),
				);
				finishInitial();
			});
			child.on("close", (code) => {
				active.closed = true;
				this.#logins.delete(provider.thing);
				active.challenge = {
					...active.challenge,
					status: code === 0 ? "authenticated" : "error",
					detail: code === 0 ? "Signed in successfully." : `Login process exited with code ${String(code)}.`,
					loginUrl: "",
					userCode: "",
					updatedAt: Date.now(),
				};
				void this.#callbacks.saveProviderAuth?.(
					provider.thing,
					toSafeAuthSummary(active.challenge, provider.info.auth.hasApiKey),
				);
				finishInitial();
			});

			const timer = setTimeout(finishInitial, 4000);
			timer.unref();
		});

		return await waitForUrl;
	}

	async #startDelegatedVibeLogin(
		provider: ProviderRuntimeConfig,
		profileDir: string,
		methodOverride?: string,
	): Promise<AcpLoginChallenge> {
		const now = Date.now();
		const spec = buildAcpSpawnSpec({
			harness: provider.harness,
			binaryPath: provider.binaryPath,
			profileDir,
		});
		const transport = this.#transportFactory({ ...spec, cwd: profileDir });
		const client = new AcpClient(transport, {}, { rpcTimeoutMs: this.#rpcTimeoutMs });

		try {
			await client.initialize({ name: "acp", version: "0.1.0" }, { clientMeta: { "browser-auth-delegated": true } });
			const res = await client.authenticate({
				methodId: "browser-auth-delegated",
				_meta: { action: "start" },
			});
			const metaRoot =
				res._meta !== null && typeof res._meta === "object" && !Array.isArray(res._meta)
					? (res._meta as Record<string, unknown>)
					: {};
			const delegated =
				metaRoot["browser-auth-delegated"] !== null &&
				typeof metaRoot["browser-auth-delegated"] === "object" &&
				!Array.isArray(metaRoot["browser-auth-delegated"])
					? (metaRoot["browser-auth-delegated"] as Record<string, unknown>)
					: {};
			const attemptId = typeof delegated.attemptId === "string" ? delegated.attemptId : "";
			const loginUrl =
				(typeof delegated.verificationUriComplete === "string" && delegated.verificationUriComplete) ||
				(typeof delegated.signInUrl === "string" && delegated.signInUrl) ||
				(typeof delegated.verificationUri === "string" && delegated.verificationUri) ||
				"";
			const userCode = typeof delegated.userCode === "string" ? delegated.userCode : "";

			if (!attemptId || !loginUrl) {
				await client.close();
				return {
					status: "error",
					method: methodOverride || "browser-auth-delegated",
					detail:
						"Mistral Vibe did not return a delegated sign-in link. You can paste a Mistral API key below instead.",
					loginUrl: "",
					userCode: "",
					updatedAt: Date.now(),
				};
			}

			const challenge: AcpLoginChallenge = {
				status: "in_progress",
				method: methodOverride || "browser-auth-delegated",
				detail: "Open the Mistral verification link in your browser and confirm the device code.",
				loginUrl,
				userCode,
				updatedAt: Date.now(),
			};

			const active: Extract<ActiveLogin, { kind: "acp-delegated" }> = {
				kind: "acp-delegated",
				client,
				attemptId,
				challenge,
				closed: false,
				completion: Promise.resolve(toSafeAuthSummary(challenge, provider.info.auth.hasApiKey)),
			};

			// Kick off background OIDC completion (10-minute window) so browser approval finishes automatically.
			const completion = (async (): Promise<AcpAuthSummary> => {
				try {
					const completeRes = await client.authenticate(
						{
							methodId: "browser-auth-delegated",
							_meta: {
								action: "complete",
								attemptId,
							},
						},
						10 * 60 * 1000,
					);
					const completeRoot =
						completeRes._meta !== null &&
						typeof completeRes._meta === "object" &&
						!Array.isArray(completeRes._meta)
							? (completeRes._meta as Record<string, unknown>)
							: {};
					const completeDelegated =
						completeRoot["browser-auth-delegated"] !== null &&
						typeof completeRoot["browser-auth-delegated"] === "object" &&
						!Array.isArray(completeRoot["browser-auth-delegated"])
							? (completeRoot["browser-auth-delegated"] as Record<string, unknown>)
							: {};
					if (completeDelegated.status !== "completed") {
						throw new Error("Mistral Vibe did not confirm completed sign-in.");
					}
					const next: AcpLoginChallenge = {
						...active.challenge,
						status: "authenticated",
						detail: "Signed in to Mistral Vibe successfully. Click Refresh Models to load your catalog.",
						loginUrl: "",
						userCode: "",
						updatedAt: Date.now(),
					};
					active.challenge = next;
					const summary = toSafeAuthSummary(next, provider.info.auth.hasApiKey);
					await this.#callbacks.saveProviderAuth?.(provider.thing, summary);
					return summary;
				} catch (err) {
					const msg = redactSecrets(err instanceof Error ? err.message : String(err));
					const next: AcpLoginChallenge = {
						...active.challenge,
						status: "error",
						detail: active.closed ? "Sign-in cancelled." : `Mistral Vibe sign-in failed: ${msg}`,
						loginUrl: "",
						userCode: "",
						updatedAt: Date.now(),
					};
					active.challenge = next;
					const summary = toSafeAuthSummary(next, provider.info.auth.hasApiKey);
					if (!active.closed) {
						await this.#callbacks.saveProviderAuth?.(provider.thing, summary);
					}
					return summary;
				} finally {
					active.closed = true;
					if (this.#logins.get(provider.thing) === active) {
						this.#logins.delete(provider.thing);
					}
					await client.close().catch(() => {});
				}
			})();
			(active as { completion: Promise<AcpAuthSummary> }).completion = completion;
			this.#logins.set(provider.thing, active);

			await this.#callbacks.saveProviderAuth?.(
				provider.thing,
				toSafeAuthSummary(challenge, provider.info.auth.hasApiKey),
			);
			return challenge;
		} catch (err) {
			await client.close().catch(() => {});
			const msg = redactSecrets(err instanceof Error ? err.message : String(err));
			const failed: AcpLoginChallenge = {
				status: "error",
				method: methodOverride || "browser-auth-delegated",
				detail: `Failed to start Mistral Vibe sign-in: ${msg}`,
				loginUrl: "",
				userCode: "",
				updatedAt: now,
			};
			await this.#callbacks.saveProviderAuth?.(
				provider.thing,
				toSafeAuthSummary(failed, provider.info.auth.hasApiKey),
			);
			return failed;
		}
	}

	/** Submits a pasted authorization code to a running headless login process, or checks delegated Vibe OIDC completion. */
	async completeLogin(providerThing: string, code: string, hasApiKey = false): Promise<AcpAuthSummary> {
		const active = this.#logins.get(providerThing);
		if (!active || active.closed) {
			throw new Error("No active login process for this provider. Click Start Login first.");
		}
		if (active.kind === "acp-delegated") {
			let timer: ReturnType<typeof setTimeout> | undefined;
			try {
				const pending = new Promise<AcpAuthSummary>((resolve) => {
					timer = setTimeout(() => {
						resolve(toSafeAuthSummary(active.challenge, hasApiKey));
					}, 3_000);
					timer.unref();
				});
				return await Promise.race([active.completion, pending]);
			} finally {
				if (timer !== undefined) clearTimeout(timer);
			}
		}
		const trimmed = code.trim();
		const done = new Promise<AcpAuthSummary>((resolve) => {
			const timer = setTimeout(() => {
				resolve(
					toSafeAuthSummary(
						{
							...active.challenge,
							detail: "Submitted code; waiting for CLI confirmation...",
							updatedAt: Date.now(),
						},
						hasApiKey,
					),
				);
			}, 10_000);
			timer.unref();
			active.child.once("close", (exitCode) => {
				clearTimeout(timer);
				const next: AcpLoginChallenge = {
					...active.challenge,
					status: exitCode === 0 ? "authenticated" : "error",
					detail: exitCode === 0 ? "Signed in successfully." : `Login failed (exit ${String(exitCode)}).`,
					loginUrl: "",
					userCode: "",
					updatedAt: Date.now(),
				};
				active.challenge = next;
				resolve(toSafeAuthSummary(next, hasApiKey));
			});
		});

		active.child.stdin.write(`${trimmed}\n`, "utf8");
		return await done;
	}

	/** Terminates any active login process group with SIGTERM -> grace wait -> SIGKILL escalation. */
	async stopLogin(providerThing: string): Promise<void> {
		const active = this.#logins.get(providerThing);
		if (!active) return;
		this.#logins.delete(providerThing);
		if (active.closed) return;

		if (active.kind === "acp-delegated") {
			active.closed = true;
			await active.client.close().catch(() => {});
			return;
		}

		const pid = active.child.pid;
		const signalGroup = (sig: NodeJS.Signals) => {
			if (pid !== undefined && pid > 0) {
				try {
					process.kill(-pid, sig);
					return;
				} catch {
					// Fallback to direct child kill.
				}
			}
			try {
				active.child.kill(sig);
			} catch {
				// Already exited.
			}
		};

		await new Promise<void>((resolve) => {
			let settled = false;
			const finish = () => {
				if (settled) return;
				settled = true;
				clearTimeout(killTimer);
				resolve();
			};
			active.child.once("close", finish);
			try {
				if (!active.child.stdin.destroyed) active.child.stdin.end();
			} catch {
				// Ignore stdin close errors.
			}
			signalGroup("SIGTERM");
			const killTimer = setTimeout(() => {
				if (!active.closed) {
					signalGroup("SIGKILL");
				}
				setTimeout(finish, 200).unref();
			}, LOGIN_KILL_GRACE_MS);
			killTimer.unref();
		});
	}

	/** Ensures a live connected ACP session exists, reconnecting via `session/resume` if needed. */
	async ensureSession(
		sessionThing: string,
		provider: ProviderRuntimeConfig,
		initialState: AcpSessionState,
		assertAuthorized?: AssertAuthorizedCallback,
	): Promise<AcpSessionState> {
		const existing = this.#sessions.get(sessionThing);
		if (existing && !existing.client.closed) {
			this.#armIdleTimer(existing);
			return visibleState(existing);
		}
		const active = await this.#spawnAndAttach(sessionThing, provider, initialState, assertAuthorized);
		return visibleState(active);
	}

	/** Sends a prompt turn to the ACP agent, streaming chunks and awaiting completion. */
	async prompt(
		sessionThing: string,
		provider: ProviderRuntimeConfig,
		currentState: AcpSessionState,
		text: string,
		assertAuthorized?: AssertAuthorizedCallback,
		onTurnStats?: (metrics: AcpCompletedTurnMetrics) => Promise<void>,
		images: readonly AcpImage[] = [],
	): Promise<AcpSessionState> {
		let active = this.#sessions.get(sessionThing);
		if (active && !active.client.closed) {
			if (provider.local) {
				const canReuseWarmLocal =
					active.local &&
					active.localGrantId !== undefined &&
					active.localGrantId === provider.local.grantId &&
					active.localBinding === provider.local.binding &&
					!provider.local.bin &&
					!provider.githubToken;
				if (!canReuseWarmLocal) throw new Error("Local access requires a fresh process.");
			} else if (active.local) {
				throw new Error("Isolated turn cannot reuse a local process.");
			}
		}
		if (!active || active.client.closed) {
			try {
				active = await this.#spawnAndAttach(sessionThing, provider, currentState, assertAuthorized);
			} catch (err) {
				// Only startup errors can guarantee that session/prompt was never dispatched.
				if (err instanceof AcpRpcError && err.code === -32000 && /authentication required/i.test(err.message))
					throw new Error(
						"Not sent: ACP authentication required. Check sign-in in the ACP provider settings. Local tools access is separate.",
					);
				throw err;
			}
		}
		if (active.running) {
			throw new Error("ACP session is already running a turn");
		}
		provider.local?.check();
		active.client.checkImages(images);
		this.#clearIdleTimer(active);
		active.running = true;

		const now = Date.now();
		const userMsg: AcpTranscriptItem = {
			id: uuidv7(),
			role: "user",
			text,
			thought: "",
			tools: [],
			status: "done",
			error: "",
			createdAt: now,
			updatedAt: now,
		};
		const assistantId = uuidv7();
		const assistantMsg: AcpTranscriptItem = {
			id: assistantId,
			role: "assistant",
			text: "",
			thought: "",
			tools: [],
			status: "streaming",
			error: "",
			createdAt: now,
			updatedAt: now,
		};

		active.activeTurnId = assistantId;
		active.turnFirstTokenAt = null;
		active.turnStartInputTokens = active.state.usage.inputTokens;
		active.turnStartOutputTokens = active.state.usage.outputTokens;
		active.turnStartCachedTokens = active.state.usage.cachedTokens;
		active.turnStartCostUsd = active.state.usage.costUsd;
		active.turnReportedTps = 0;
		active.state = {
			...active.state,
			status: "running",
			retryMessage: "",
			error: "",
			pendingPermission: null,
			pendingElicitation: null,
			transcript: [...active.state.transcript, userMsg, assistantMsg],
			updatedAt: now,
		};
		await this.#flushNow(active);

		const startedAt = Date.now();
		active.turnStartedAt = startedAt;
		try {
			provider.local?.check();
			const outgoing = provider.local?.bin
				? "Delegation is enabled for this turn. Use roam_delegate for child actions, or roam threads send <local Pi UUID> --prompt TEXT for a reviewed follow-up. Never request a Roam API key or retry automatically.\n\n" +
					text
				: provider.mcpServers?.some((s) => s.name === "roam-delegate")
					? "Delegation is enabled for this turn. For requested Pi or ACP thread actions use the roam_delegate MCP tool, not the roam CLI or API keys. If unavailable, report that the MCP bridge is unavailable.\n\n" +
						text
					: text;
			const res = await active.client.prompt(active.acpSessionId, outgoing, images);
			const finishedAt = Date.now();
			const elapsedMs = Math.max(0, finishedAt - startedAt);
			const finalStatus: AcpTranscriptItem["status"] = res.stopReason === "cancelled" ? "cancelled" : "done";

			const rawUsage = {
				...active.state.usage,
				...(res.usage ?? {}),
			};
			const deltaOut = rawUsage.outputTokens - active.turnStartOutputTokens;
			const turnOutputTokens =
				deltaOut > 0 ? deltaOut : (res.usage?.outputTokens ?? 0) > 0 ? (res.usage?.outputTokens ?? 0) : 0;
			const reportedTps =
				res.usage?.tokensPerSecond && res.usage.tokensPerSecond > 0
					? res.usage.tokensPerSecond
					: active.turnReportedTps > 0
						? active.turnReportedTps
						: 0;
			const computedTps =
				reportedTps > 0
					? reportedTps
					: turnOutputTokens > 0 && elapsedMs > 0
						? (turnOutputTokens * 1000) / elapsedMs
						: 0;
			const measuredTtftMs =
				active.turnFirstTokenAt !== null ? Math.max(0, active.turnFirstTokenAt - startedAt) : undefined;

			active.state = this.#updateTurn(active.state, assistantId, (turn) => ({
				...turn,
				status: finalStatus,
				updatedAt: finishedAt,
				...(measuredTtftMs !== undefined ? { ttftMs: measuredTtftMs } : {}),
				durationMs: elapsedMs,
				...(turnOutputTokens > 0 ? { outputTokens: turnOutputTokens } : {}),
				...(computedTps > 0 ? { tokensPerSecond: computedTps } : {}),
			}));
			const mergedUsage = {
				...rawUsage,
				durationMs: res.usage?.durationMs ?? (rawUsage.durationMs || elapsedMs),
				...(computedTps > 0 ? { tokensPerSecond: computedTps } : {}),
			};
			active.state = {
				...active.state,
				status: "idle",
				retryMessage: "",
				pendingPermission: null,
				pendingElicitation: null,
				usage: mergedUsage,
				updatedAt: finishedAt,
			};
			await this.#flushNow(active);
			const deltaIn = rawUsage.inputTokens - active.turnStartInputTokens;
			const turnInputTokens =
				deltaIn > 0 ? deltaIn : (res.usage?.inputTokens ?? 0) > 0 ? (res.usage?.inputTokens ?? 0) : 0;
			const deltaCached = rawUsage.cachedTokens - active.turnStartCachedTokens;
			const turnCachedTokens =
				deltaCached > 0 ? deltaCached : (res.usage?.cachedTokens ?? 0) > 0 ? (res.usage?.cachedTokens ?? 0) : 0;
			const deltaCost = rawUsage.costUsd - active.turnStartCostUsd;
			const turnCostUsd = deltaCost > 0 ? deltaCost : (res.usage?.costUsd ?? 0) > 0 ? (res.usage?.costUsd ?? 0) : 0;
			const finishedTurn = active.state.transcript.find((t) => t.id === assistantId);
			const turnMetrics: AcpCompletedTurnMetrics = {
				thing: sessionThing,
				turnId: assistantId,
				harness: provider.harness,
				model: active.state.model || provider.info.detectedAgentName || provider.harness,
				thinking: active.state.thoughtLevel || "",
				at: finishedAt,
				inputTokens: Math.max(0, Math.round(turnInputTokens)),
				outputTokens: Math.max(0, Math.round(turnOutputTokens)),
				cachedTokens: Math.max(0, Math.round(turnCachedTokens)),
				costUsd: Math.max(0, turnCostUsd),
				durationMs: Math.max(0, Math.round(elapsedMs)),
				ttftMs: measuredTtftMs !== undefined ? Math.max(0, Math.round(measuredTtftMs)) : 0,
				contextUsed: Math.max(0, Math.round(rawUsage.contextUsed || 0)),
				contextSize: Math.max(0, Math.round(rawUsage.contextSize || 0)),
				stopReason: res.stopReason || "end_turn",
				toolCalls: finishedTurn?.tools.length ?? 0,
			};
			try {
				await (onTurnStats ?? this.#callbacks.recordTurnStats)?.(turnMetrics);
			} catch {
				// A sender can disconnect during permission review, releasing its stats bridge.
				// The reply is already committed; optional telemetry must not mark it failed.
			}
			return visibleState(active);
		} catch (err) {
			const failedAt = Date.now();
			const rawMessage = err instanceof AcpRpcError ? err.message : err instanceof Error ? err.message : String(err);
			const message = redactSecrets(rawMessage);
			const measuredTtftMs =
				active.turnFirstTokenAt !== null ? Math.max(0, active.turnFirstTokenAt - startedAt) : undefined;

			active.state = this.#updateTurn(active.state, assistantId, (turn) => ({
				...turn,
				status: "error",
				error: message,
				updatedAt: failedAt,
				...(measuredTtftMs !== undefined ? { ttftMs: measuredTtftMs } : {}),
				durationMs: Math.max(0, failedAt - startedAt),
			}));
			active.state = {
				...active.state,
				status: "error",
				retryMessage: "",
				error: message,
				pendingPermission: null,
				pendingElicitation: null,
				updatedAt: failedAt,
			};
			await this.#flushNow(active);
			return visibleState(active);
		} finally {
			active.running = false;
			active.activeTurnId = null;
			active.turnStartedAt = 0;
			active.turnFirstTokenAt = null;
			active.turnReportedTps = 0;
			this.#cancelAllPending(active);
			if (!active.client.closed) {
				this.#armIdleTimer(active);
			}
		}
	}

	/** Cancels an active turn and resolves ALL pending permission/elicitation requests as cancelled. */
	async cancel(sessionThing: string, fallbackState: AcpSessionState): Promise<AcpSessionState> {
		const active = this.#sessions.get(sessionThing);
		if (!active) {
			const cleared: AcpSessionState = {
				...fallbackState,
				status: "idle",
				retryMessage: "",
				pendingPermission: null,
				pendingElicitation: null,
				updatedAt: Date.now(),
			};
			await this.#callbacks.saveSession(sessionThing, cleared);
			return cleared;
		}

		this.#cancelAllPending(active);
		active.client.cancel(active.acpSessionId);

		const now = Date.now();
		if (active.activeTurnId) {
			active.state = this.#updateTurn(active.state, active.activeTurnId, (turn) => ({
				...turn,
				status: "cancelled",
				updatedAt: now,
			}));
		}
		active.state = {
			...active.state,
			status: "idle",
			retryMessage: "",
			pendingPermission: null,
			pendingElicitation: null,
			updatedAt: now,
		};
		await this.#flushNow(active);
		return visibleState(active);
	}

	/** Answers a live `session/request_permission` prompt by requestId (supports concurrent requests). */
	async respondPermission(
		sessionThing: string,
		requestId: string,
		answer: AcpPermissionAnswer,
	): Promise<AcpSessionState> {
		const active = this.#sessions.get(sessionThing);
		const resolver = active?.pendingPermissions.get(requestId);
		if (!active || !resolver) {
			throw new Error(`No pending permission request with id "${requestId}"`);
		}
		active.pendingPermissions.delete(requestId);
		const idx = active.pendingPermissionQueue.findIndex((item) => item.requestId === requestId);
		if (idx >= 0) active.pendingPermissionQueue.splice(idx, 1);

		const nextPerm = active.pendingPermissionQueue[0] ?? null;
		const nextElicit = active.pendingElicitationQueue[0] ?? null;
		const nextStatus: AcpSessionState["status"] = nextPerm
			? "waiting_permission"
			: nextElicit
				? "waiting_elicitation"
				: active.running
					? "running"
					: "idle";

		active.state = {
			...active.state,
			status: nextStatus,
			pendingPermission: nextPerm,
			pendingElicitation: nextElicit,
			updatedAt: Date.now(),
		};
		await this.#flushNow(active);
		resolver.resolve(answer);
		return visibleState(active);
	}

	/** Answers a live `elicitation/create` prompt by requestId (supports concurrent requests). */
	async respondElicitation(
		sessionThing: string,
		requestId: string,
		answer: AcpElicitationAnswer,
	): Promise<AcpSessionState> {
		const active = this.#sessions.get(sessionThing);
		const resolver = active?.pendingElicitations.get(requestId);
		if (!active || !resolver) {
			throw new Error(`No pending elicitation request with id "${requestId}"`);
		}
		active.pendingElicitations.delete(requestId);
		const idx = active.pendingElicitationQueue.findIndex((item) => item.requestId === requestId);
		if (idx >= 0) active.pendingElicitationQueue.splice(idx, 1);

		const nextPerm = active.pendingPermissionQueue[0] ?? null;
		const nextElicit = active.pendingElicitationQueue[0] ?? null;
		const nextStatus: AcpSessionState["status"] = nextElicit
			? "waiting_elicitation"
			: nextPerm
				? "waiting_permission"
				: active.running
					? "running"
					: "idle";

		active.state = {
			...active.state,
			status: nextStatus,
			pendingPermission: nextPerm,
			pendingElicitation: nextElicit,
			updatedAt: Date.now(),
		};
		await this.#flushNow(active);
		resolver.resolve(answer);
		return visibleState(active);
	}

	/** Switches model on the session (connects first if idle). */
	async setModel(
		sessionThing: string,
		provider: ProviderRuntimeConfig,
		currentState: AcpSessionState,
		model: string,
		assertAuthorized?: AssertAuthorizedCallback,
	): Promise<AcpSessionState> {
		const active =
			this.#sessions.get(sessionThing) && !this.#sessions.get(sessionThing)!.client.closed
				? this.#sessions.get(sessionThing)!
				: await this.#spawnAndAttach(sessionThing, provider, currentState, assertAuthorized);

		const updatedOptions = await active.client.setModel(active.acpSessionId, model);
		active.state = {
			...active.state,
			model,
			...(updatedOptions ? { configOptions: updatedOptions } : {}),
			updatedAt: Date.now(),
		};
		await this.#flushNow(active);
		this.#armIdleTimer(active);
		return visibleState(active);
	}

	/** Switches mode on the session (connects first if idle). */
	async setMode(
		sessionThing: string,
		provider: ProviderRuntimeConfig,
		currentState: AcpSessionState,
		mode: string,
		assertAuthorized?: AssertAuthorizedCallback,
	): Promise<AcpSessionState> {
		const active =
			this.#sessions.get(sessionThing) && !this.#sessions.get(sessionThing)!.client.closed
				? this.#sessions.get(sessionThing)!
				: await this.#spawnAndAttach(sessionThing, provider, currentState, assertAuthorized);

		await active.client.setMode(active.acpSessionId, mode);
		active.state = {
			...active.state,
			mode,
			updatedAt: Date.now(),
		};
		await this.#flushNow(active);
		this.#armIdleTimer(active);
		return visibleState(active);
	}

	/** Sets a session config option (`thought_level`, `thinking`, etc.). */
	async setOption(
		sessionThing: string,
		provider: ProviderRuntimeConfig,
		currentState: AcpSessionState,
		configId: string,
		value: string,
		assertAuthorized?: AssertAuthorizedCallback,
	): Promise<AcpSessionState> {
		const active =
			this.#sessions.get(sessionThing) && !this.#sessions.get(sessionThing)!.client.closed
				? this.#sessions.get(sessionThing)!
				: await this.#spawnAndAttach(sessionThing, provider, currentState, assertAuthorized);

		const matchingOpt = active.state.configOptions.find(
			(o) =>
				o.id === configId ||
				(configId === "thought_level" && (o.category === "thought_level" || o.id === "thinking")),
		);
		const wireId = matchingOpt?.id ?? configId;
		const updatedOptions = await active.client.setConfigOption(active.acpSessionId, wireId, value);

		const nextOptions =
			updatedOptions ??
			active.state.configOptions.map((opt) => (opt.id === wireId ? { ...opt, current: value } : opt));
		const nextThoughtLevel =
			configId === "thought_level" || configId === "thinking" || matchingOpt?.category === "thought_level"
				? value
				: (findThoughtLevel(nextOptions) ?? active.state.thoughtLevel);

		active.state = {
			...active.state,
			configOptions: nextOptions,
			thoughtLevel: nextThoughtLevel,
			...(configId === "model" ? { model: value } : {}),
			...(configId === "mode" ? { mode: value } : {}),
			updatedAt: Date.now(),
		};
		await this.#flushNow(active);
		this.#armIdleTimer(active);
		return visibleState(active);
	}

	/** Forks the ACP session when advertised by agentCapabilities. */
	async fork(
		sessionThing: string,
		provider: ProviderRuntimeConfig,
		currentState: AcpSessionState,
		assertAuthorized?: AssertAuthorizedCallback,
	): Promise<{ readonly acpSessionId: string }> {
		const active =
			this.#sessions.get(sessionThing) && !this.#sessions.get(sessionThing)!.client.closed
				? this.#sessions.get(sessionThing)!
				: await this.#spawnAndAttach(sessionThing, provider, currentState, assertAuthorized);
		const forked = await active.client.forkSession(active.acpSessionId, active.state.folder);
		this.#armIdleTimer(active);
		return { acpSessionId: forked.sessionId };
	}

	/** Tears down a specific session's live subprocess. */
	async closeSession(sessionThing: string): Promise<void> {
		const active = this.#sessions.get(sessionThing);
		if (!active) return;
		this.#sessions.delete(sessionThing);
		this.#clearIdleTimer(active);
		if (active.flushTimer) {
			clearTimeout(active.flushTimer);
			active.flushTimer = null;
		}
		this.#cancelAllPending(active);
		await active.client.close();
	}

	/** Shuts down all live session subprocesses and login helpers. */
	async closeAll(): Promise<void> {
		const sessionKeys = [...this.#sessions.keys()];
		const loginKeys = [...this.#logins.keys()];
		await Promise.all([...sessionKeys.map((k) => this.closeSession(k)), ...loginKeys.map((k) => this.stopLogin(k))]);
	}

	async #spawnAndAttach(
		sessionThing: string,
		provider: ProviderRuntimeConfig,
		currentState: AcpSessionState,
		assertAuthorized?: AssertAuthorizedCallback,
	): Promise<ActiveSession> {
		const profileDir = ensureIsolatedProfileDir(provider.profileDir);
		const spec = buildAcpSpawnSpec({
			harness: provider.harness,
			binaryPath: provider.binaryPath,
			profileDir,
			apiKey: provider.apiKey,
			trustedLocal: !!provider.local,
		});
		if (provider.local) {
			provider.local.check();
			if (provider.local.bin) spec.env.PATH = `${provider.local.bin}:${spec.env.PATH}`;
			if (provider.local.roamSocket) spec.env.PIROAM_LOCAL_SOCKET = provider.local.roamSocket;
		}
		// Never pass the one-shot credential to login/model discovery.
		if (provider.githubToken) spec.env.GH_TOKEN = provider.githubToken;
		const cwd = existsSync(currentState.folder) ? currentState.folder : tmpdir();
		const transport = this.#transportFactory({ ...spec, cwd });

		const active: ActiveSession = {
			github: !!provider.githubToken,
			local: !!provider.local,
			...(provider.local?.grantId ? { localGrantId: provider.local.grantId } : {}),
			...(provider.local?.binding ? { localBinding: provider.local.binding } : {}),
			thing: sessionThing,
			client: null as unknown as AcpClient,
			acpSessionId: currentState.acpSessionId,
			state: currentState,
			activeTurnId: null,
			turnStartedAt: 0,
			turnFirstTokenAt: null,
			turnStartInputTokens: 0,
			turnStartOutputTokens: 0,
			turnStartCachedTokens: 0,
			turnStartCostUsd: 0,
			turnReportedTps: 0,
			running: false,
			pendingPermissions: new Map(),
			pendingPermissionQueue: [],
			pendingElicitations: new Map(),
			pendingElicitationQueue: [],
			flushTimer: null,
			idleTimer: null,
			saveChain: Promise.resolve(),
		};

		const client = new AcpClient(
			transport,
			{
				onUpdate: (_acpSid, update) => this.#applyUpdate(active, update),
				onPermissionRequest: async (_acpSid, req) => {
					return await new Promise<AcpPermissionAnswer>((resolve) => {
						active.pendingPermissions.set(req.requestId, { requestId: req.requestId, resolve });
						active.pendingPermissionQueue.push(req);
						active.state = {
							...active.state,
							status: "waiting_permission",
							pendingPermission: active.pendingPermissionQueue[0] ?? req,
							updatedAt: Date.now(),
						};
						void this.#flushNow(active);
					});
				},
				onElicitationRequest: async (_acpSid, req) => {
					return await new Promise<AcpElicitationAnswer>((resolve) => {
						active.pendingElicitations.set(req.requestId, { requestId: req.requestId, resolve });
						active.pendingElicitationQueue.push(req);
						active.state = {
							...active.state,
							status: "waiting_elicitation",
							pendingElicitation: active.pendingElicitationQueue[0] ?? req,
							updatedAt: Date.now(),
						};
						void this.#flushNow(active);
					});
				},
				onClose: (info) => {
					this.#handleProcessClose(active, info.code, info.signal, info.stderrTail, info.error);
				},
			},
			{ rpcTimeoutMs: this.#rpcTimeoutMs },
		);

		(active as { client: AcpClient }).client = client;
		this.#sessions.set(sessionThing, active);

		try {
			const init = await client.initialize({ name: "acp", version: "0.1.0" });

			// Critical security check: inspect `agentInfo` on EVERY live session startup BEFORE
			// calling `session/new` or `session/resume`, so unprobed `custom` Antigravity wrappers
			// can never bypass single-owner enforcement!
			const detectedAntigravity =
				provider.harness === "antigravity" ||
				provider.info.isAntigravity ||
				isAntigravityBinary(provider.binaryPath) ||
				isAntigravityAgentInfo(init.agentInfo);

			if (detectedAntigravity && !provider.info.isAntigravity) {
				await this.#callbacks.saveProviderDetected?.(provider.thing, {
					isAntigravity: true,
					detectedAgentName: init.agentInfo.title ?? init.agentInfo.name,
					detectedVersion: init.agentInfo.version,
				});
			}

			await assertAuthorized?.(detectedAntigravity, init.agentInfo);

			provider.local?.check();
			if (
				(provider.githubToken || provider.local) &&
				!init.capabilities.resumeSession &&
				!init.capabilities.loadSession
			)
				throw new Error("Scoped access requires a resumable ACP session.");
			if (provider.mcpServers?.length && !init.capabilities.resumeSession && !init.capabilities.loadSession)
				throw new Error("Delegation requires a resumable ACP session.");
			let opened =
				currentState.acpSessionId.length > 0
					? await client.resumeOrLoadSession(currentState.acpSessionId, currentState.folder, provider.mcpServers)
					: await client.newSession(currentState.folder, provider.mcpServers);

			if (currentState.model && currentState.model !== opened.currentModel) {
				try {
					const opts = await client.setModel(opened.sessionId, currentState.model);
					if (opts) opened = { ...opened, configOptions: opts };
					opened = { ...opened, currentModel: currentState.model };
				} catch {
					// Keep agent default if previously selected model is unavailable.
				}
			}
			if (currentState.mode && currentState.mode !== opened.currentMode) {
				try {
					await client.setMode(opened.sessionId, currentState.mode);
					opened = { ...opened, currentMode: currentState.mode };
				} catch {
					// Keep agent default mode.
				}
			}
			if (currentState.thoughtLevel && currentState.thoughtLevel !== opened.thoughtLevel) {
				const thoughtOpt = opened.configOptions.find(
					(o) => o.category === "thought_level" || o.id === "thought_level" || o.id === "thinking",
				);
				if (thoughtOpt) {
					try {
						const opts = await client.setConfigOption(opened.sessionId, thoughtOpt.id, currentState.thoughtLevel);
						if (opts) opened = { ...opened, configOptions: opts };
						opened = { ...opened, thoughtLevel: currentState.thoughtLevel };
					} catch {
						// Ignore unsupported saved thought level.
					}
				}
			}

			active.acpSessionId = opened.sessionId;
			active.state = {
				...active.state,
				acpSessionId: opened.sessionId,
				status: "idle",
				error: "",
				retryMessage: "",
				capabilities: init.capabilities,
				models: opened.models.length > 0 ? opened.models : active.state.models,
				modes: opened.modes.length > 0 ? opened.modes : active.state.modes,
				configOptions: opened.configOptions.length > 0 ? opened.configOptions : active.state.configOptions,
				model: opened.currentModel || active.state.model,
				mode: opened.currentMode || active.state.mode,
				thoughtLevel: opened.thoughtLevel || active.state.thoughtLevel,
				pendingPermission: null,
				pendingElicitation: null,
				updatedAt: Date.now(),
			};
			await this.#flushNow(active);
			this.#armIdleTimer(active);
			return active;
		} catch (err) {
			this.#sessions.delete(sessionThing);
			await client.close();
			throw err;
		}
	}

	#applyUpdate(active: ActiveSession, update: AcpNormalizedUpdate): void {
		const now = Date.now();
		let immediate = false;
		const captureFirstToken = (): number | undefined => {
			if (active.turnFirstTokenAt === null && active.turnStartedAt > 0) {
				active.turnFirstTokenAt = now;
			}
			return active.turnFirstTokenAt !== null && active.turnStartedAt > 0
				? Math.max(0, active.turnFirstTokenAt - active.turnStartedAt)
				: undefined;
		};

		if (update.kind === "message_chunk") {
			if (active.activeTurnId) {
				const ttftMs = captureFirstToken();
				active.state = this.#updateTurn(active.state, active.activeTurnId, (turn) => ({
					...turn,
					text: turn.text + update.text,
					...(ttftMs !== undefined && turn.ttftMs === undefined ? { ttftMs } : {}),
					updatedAt: now,
				}));
				active.state = { ...active.state, retryMessage: "", updatedAt: now };
			}
		} else if (update.kind === "thought_chunk") {
			if (active.activeTurnId) {
				const ttftMs = captureFirstToken();
				active.state = this.#updateTurn(active.state, active.activeTurnId, (turn) => ({
					...turn,
					thought: turn.thought + update.text,
					...(ttftMs !== undefined && turn.ttftMs === undefined ? { ttftMs } : {}),
					updatedAt: now,
				}));
				active.state = { ...active.state, updatedAt: now };
			}
		} else if (update.kind === "tool_call") {
			immediate = true;
			if (active.activeTurnId) {
				const ttftMs = captureFirstToken();
				active.state = this.#updateTurn(active.state, active.activeTurnId, (turn) => {
					const idx = turn.tools.findIndex((t) => t.id === update.id);
					const prev = idx >= 0 ? turn.tools[idx] : undefined;
					const merged: AcpToolCallItem = {
						id: update.id,
						title: update.title || prev?.title || update.id,
						kind: update.toolKind || prev?.kind || "",
						status: update.status || prev?.status || "in_progress",
						input: update.input || prev?.input || "",
						output: update.output || prev?.output || "",
						diffs: update.diffs.length > 0 ? update.diffs : (prev?.diffs ?? []),
					};
					const nextTools =
						idx >= 0 ? turn.tools.map((t, i) => (i === idx ? merged : t)) : [...turn.tools, merged];
					return {
						...turn,
						tools: nextTools,
						...(ttftMs !== undefined && turn.ttftMs === undefined ? { ttftMs } : {}),
						updatedAt: now,
					};
				});
				active.state = { ...active.state, updatedAt: now };
			}
		} else if (update.kind === "config_options") {
			immediate = true;
			const thoughtLevel = update.thoughtLevel ?? findThoughtLevel(update.configOptions);
			active.state = {
				...active.state,
				configOptions: update.configOptions,
				...(thoughtLevel !== undefined ? { thoughtLevel } : {}),
				updatedAt: now,
			};
		} else if (update.kind === "current_mode") {
			immediate = true;
			active.state = {
				...active.state,
				mode: update.mode,
				updatedAt: now,
			};
		} else if (update.kind === "usage") {
			immediate = true;
			if (update.usage.tokensPerSecond !== undefined && update.usage.tokensPerSecond > 0) {
				active.turnReportedTps = update.usage.tokensPerSecond;
			}
			active.state = {
				...active.state,
				usage: {
					...active.state.usage,
					...update.usage,
				},
				updatedAt: now,
			};
		} else if (update.kind === "retrying") {
			immediate = true;
			active.state = {
				...active.state,
				retryMessage: redactSecrets(update.message),
				updatedAt: now,
			};
		}

		if (immediate) {
			void this.#flushNow(active);
		} else {
			this.#scheduleFlush(active);
		}
	}

	#handleProcessClose(
		active: ActiveSession,
		code: number | null,
		signal: NodeJS.Signals | null,
		stderrTail: string,
		error?: string,
	): void {
		if (this.#sessions.get(active.thing) === active) {
			this.#sessions.delete(active.thing);
		}
		this.#clearIdleTimer(active);
		if (active.flushTimer) {
			clearTimeout(active.flushTimer);
			active.flushTimer = null;
		}

		this.#cancelAllPending(active);

		if (active.running) {
			const now = Date.now();
			const rawDetail = error
				? `ACP agent crashed: ${error}`
				: `ACP agent exited mid-turn (code=${String(code)}, signal=${String(signal)})${stderrTail ? ` — ${stderrTail}` : ""}`;
			const detail = redactSecrets(rawDetail);
			if (active.activeTurnId) {
				active.state = this.#updateTurn(active.state, active.activeTurnId, (turn) => ({
					...turn,
					status: "error",
					error: detail,
					updatedAt: now,
				}));
			}
			active.state = {
				...active.state,
				status: "error",
				retryMessage: "",
				error: detail,
				pendingPermission: null,
				pendingElicitation: null,
				updatedAt: now,
			};
			void this.#flushNow(active);
		}
	}

	#cancelAllPending(active: ActiveSession): void {
		for (const [id, resolver] of [...active.pendingPermissions.entries()]) {
			active.pendingPermissions.delete(id);
			resolver.resolve({ outcome: "cancelled" });
		}
		active.pendingPermissionQueue.length = 0;

		for (const [id, resolver] of [...active.pendingElicitations.entries()]) {
			active.pendingElicitations.delete(id);
			resolver.resolve({ action: "cancel" });
		}
		active.pendingElicitationQueue.length = 0;
	}

	#updateTurn(
		state: AcpSessionState,
		turnId: string,
		updater: (turn: AcpTranscriptItem) => AcpTranscriptItem,
	): AcpSessionState {
		return {
			...state,
			transcript: state.transcript.map((item) => (item.id === turnId ? updater(item) : item)),
		};
	}

	#scheduleFlush(active: ActiveSession): void {
		if (active.flushTimer !== null) return;
		active.flushTimer = setTimeout(() => {
			active.flushTimer = null;
			void this.#flushNow(active);
		}, CHUNK_BATCH_MS);
		active.flushTimer.unref();
	}

	#flushNow(active: ActiveSession): Promise<void> {
		if (active.flushTimer !== null) {
			clearTimeout(active.flushTimer);
			active.flushTimer = null;
		}
		const snapshot = visibleState(active);
		active.saveChain = active.saveChain
			.catch(() => {})
			.then(() => this.#callbacks.saveSession(active.thing, snapshot));
		return active.saveChain;
	}

	#armIdleTimer(active: ActiveSession): void {
		this.#clearIdleTimer(active);
		if (active.running) return;
		active.idleTimer = setTimeout(() => {
			if (!active.running) {
				void this.closeSession(active.thing);
			}
		}, this.#idleMs);
		active.idleTimer.unref();
	}

	#clearIdleTimer(active: ActiveSession): void {
		if (active.idleTimer !== null) {
			clearTimeout(active.idleTimer);
			active.idleTimer = null;
		}
	}
}
