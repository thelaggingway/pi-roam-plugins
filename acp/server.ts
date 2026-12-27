// Server facet for `acp`:
// - Serves `AcpStore` + internal `AcpHostBridge` (owning `AcpSupervisor` Chord lifecycle).
// - Serves `AcpProviderKind` and `AcpSessionKind` with `policy: { restrict: {} }`.
// - Enforces strict single-owner Antigravity TOS checks on every provider/session call AND immediately
//   after `initialize` `agentInfo` on unprobed `custom` wrappers before `session/new` or `session/resume`.
// - Fails CLOSED on folder authorization via Pi Roam's `placeReachNow` + `reachMachine` + `reachablePath`.
// - Keeps headless login URLs & device codes strictly in ephemeral server memory (owner-only methods).
// - Stores optional API keys strictly in Pi Roam `Secrets` (never plaintext in SQL).

import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import {
	BACKGROUND_CONTEXT,
	type Caller,
	type Ctx,
	callerKeyOf,
	defineFacet,
	type EpochMs,
	epochOf,
	forbidden,
	int,
	invalid,
	method,
	nul,
	num,
	obj,
	opt,
	type PersonId,
	type PiRoamPrincipal,
	type SessionId,
	sleep,
	str,
	type ThingId,
	ThingsList,
	union,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { ServerRuntime, serveRequestTypes, setRowFacts, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { placeReachNow, reachablePath } from "@earendil-works/pi-roam/v1/server/files";
import { Secrets, valueUnavailable, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { isAcp } from "../composer/presets.ts";
import { RoamLocalBridge } from "../roam-api/local-bridge.server.ts";
import { ALL_API_SCOPES } from "../roam-api/scopes.ts";
import { StatsRecorder } from "../stats/contract.ts";
import {
	canonicalizeProfileDir,
	defaultBinaryForHarness,
	ensureIsolatedProfileDir,
	isAntigravityBinary,
} from "./acp/harness.ts";
import { redactSecrets } from "./acp/redact.ts";
import { captureGitCheckpoint, restoreGitCheckpoint } from "./checkpoints.server.ts";
import { AcpProviderKind, type AcpSessionId, AcpSessionKind, type AcpSessionState } from "./contract.ts";
import { ExistingHandoffs, launch } from "./delegate.server.ts";
import { AcpInbox } from "./inbox.server.ts";
import { AcpApprovalRequest } from "./inbox.ts";
import { openLocalRoam } from "./local-roam.server.ts";
import { openLocalRoamApi } from "./local-roam-api.server.ts";
import { type LocalGrant, localExecutable, monitorGrant, requirePrivateLocal } from "./local-tools.server.ts";
import { messages } from "./messages.ts";
import { Delegation } from "./orchestration.server.ts";
import { acpPlugin } from "./plugin.ts";
import { listSharedMcpNames, resolveSharedMcp, reviewSharedMcp } from "./shared-mcp.server.ts";
import { AcpSmartHook } from "./smart.server.ts";
import { AcpStore, emptyProviderInfo, emptySessionState, type StoredProviderRecord, serveAcpStore } from "./store.ts";
import { AcpSupervisor, type AssertAuthorizedCallback, type ProviderRuntimeConfig } from "./supervisor.ts";

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();

/** Internal local contract providing access to `ServerRuntime.dataDir` and `MachineConnections` inside server calls. */
const AcpHostBridge = acpPlugin.local("host-bridge", {
	version: 1,
	params: {},
	members: {
		dataDir: method(obj({}), str()),
		verifyFolder: method(
			obj({
				workspace: str(),
				machine: str(),
				folder: str(),
				callerKind: str(),
				callerId: opt(str()),
			}),
			str(),
		),
		resolveThisDevice: method(obj({}), union([str(), nul()])),
		recordStats: method(
			obj({
				thing: str(),
				turnId: str(),
				harness: str(),
				model: str(),
				thinking: str(),
				at: int(),
				inputTokens: int(),
				outputTokens: int(),
				cachedTokens: int(),
				costUsd: num(),
				durationMs: int(),
				ttftMs: int(),
				contextUsed: int(),
				contextSize: int(),
				stopReason: str(),
				toolCalls: int(),
			}),
			nul(),
		),
	},
});

export default defineFacet((host, self) => {
	serveAcpStore(host);
	// Native Pi Roam Inbox request type for pending ACP permissions/elicitation (strict single owner for Antigravity).
	serveRequestTypes(self, [AcpApprovalRequest]);

	let activeStore: import("@earendil-works/pi-roam/v1").Reference<typeof AcpStore> | undefined;
	let activeRuntimeHost: (() => import("@earendil-works/pi-roam/v1").Host<PiRoamPrincipal> | undefined) | undefined;

	const handoffs = new ExistingHandoffs();
	const teams = new Map<string, Delegation>();
	const localTurns = new Map<string, { person: string; revoke: () => void }>();
	const receipts = new Map<string, { expires: number; binding: string; receipt: string; signIn: string }>();
	const grants = new Map<string, LocalGrant>();
	const warmLocalSessions = new Map<string, { grantId: string; binding: string }>();
	const warmLocalRoamSockets = new Map<string, { grantId: string; socketPath: string; close: () => void }>();
	const observers = new Map<string, Set<() => void>>();
	function notify(id: string) {
		for (const cb of observers.get(id) ?? []) cb();
	}
	function closeWarmRoamSocket(id: string) {
		const sock = warmLocalRoamSockets.get(id);
		if (!sock) return;
		warmLocalRoamSockets.delete(id);
		sock.close();
	}
	function forget(id: string, grant = grants.get(id)) {
		if (!grant || grants.get(id) !== grant) return;
		grants.delete(id);
		warmLocalSessions.delete(id);
		closeWarmRoamSocket(id);
		grant.abort.abort();
		localTurns.get(id)?.revoke();
		void supervisor.closeSession(id).catch(() => {});
		notify(id);
	}
	const prompting = new Set<string>();
	const inbox = new AcpInbox({
		store: () => activeStore,
		runtimeHost: () => activeRuntimeHost?.(),
		active: (sessionThing) => supervisor.hasActiveProcess(sessionThing),
		respondPermission: async (sessionThing, requestId, answer, ctx) => {
			const store = await ctx.get(AcpStore, {});
			let sessionRec: import("./store.ts").StoredSessionRecord | null = null;
			try {
				sessionRec = await store.getSession({ thing: sessionThing }, ctx);
			} finally {
				store.release();
			}
			if (!sessionRec) throw new Error("session not found");
			const next = await supervisor.respondPermission(sessionThing, requestId, answer);
			await syncSessionFacts(sessionThing as AcpSessionId, next, ctx);
			return next;
		},
		respondElicitation: async (sessionThing, requestId, answer, ctx) => {
			const store = await ctx.get(AcpStore, {});
			let sessionRec: import("./store.ts").StoredSessionRecord | null = null;
			try {
				sessionRec = await store.getSession({ thing: sessionThing }, ctx);
			} finally {
				store.release();
			}
			if (!sessionRec) throw new Error("session not found");
			const next = await supervisor.respondElicitation(sessionThing, requestId, answer);
			await syncSessionFacts(sessionThing as AcpSessionId, next, ctx);
			return next;
		},
	});
	const supervisor = new AcpSupervisor({
		saveSession: async (thing, state) => {
			if (!activeStore) return;
			try {
				await activeStore.saveSession({ thing, session: state }, BACKGROUND_CONTEXT);
				inbox.note(thing, state);
			} catch {
				// Ignore late flush if session was deleted concurrently.
			}
		},
		saveProviderAuth: async (thing, auth) => {
			if (!activeStore) return;
			try {
				const rec = await activeStore.getProvider({ thing }, BACKGROUND_CONTEXT);
				if (!rec) return;
				await activeStore.updateProvider(
					{ thing, info: { ...rec.info, auth, updatedAt: Date.now() } },
					BACKGROUND_CONTEXT,
				);
			} catch {
				// Ignore late update if provider was deleted.
			}
		},
		saveProviderDetected: async (thing, detected) => {
			if (!activeStore) return;
			try {
				const rec = await activeStore.getProvider({ thing }, BACKGROUND_CONTEXT);
				if (!rec) return;
				await activeStore.updateProvider(
					{
						thing,
						info: {
							...rec.info,
							isAntigravity: rec.info.isAntigravity || detected.isAntigravity,
							detectedAgentName: detected.detectedAgentName || rec.info.detectedAgentName,
							detectedVersion: detected.detectedVersion || rec.info.detectedVersion,
							updatedAt: Date.now(),
						},
					},
					BACKGROUND_CONTEXT,
				);
			} catch {
				// Ignore late update if provider was deleted.
			}
		},
	});

	// Host bridge object: owns Chord lifecycle for `supervisor`, `ServerRuntime`, and `MachineConnections`.
	host.serve(AcpHostBridge, (_params, self) => {
		const storeRef = self.get(AcpStore, {});
		const runtimeReg = self.registry(ServerRuntime);
		const machinesReg = self.registry(MachineConnections);

		self.open(
			async () => {
				activeStore = storeRef;
				activeRuntimeHost = () => runtimeReg.value?.host;
			},
			() => {
				if (activeStore === storeRef) {
					activeStore = undefined;
				}
				activeRuntimeHost = undefined;
				for (const id of grants.keys()) forget(id);
				for (const id of [...warmLocalRoamSockets.keys()]) closeWarmRoamSocket(id);
				for (const group of teams.values()) group.close();
				teams.clear();
				inbox.close();
				void supervisor.closeAll();
			},
		);

		return {
			dataDir: async () => runtimeReg.value?.dataDir ?? path.join(process.cwd(), ".acp-data"),
			recordStats: async (metrics, ctx) => {
				try {
					const recorder = await ctx.get(StatsRecorder, { session: metrics.thing as unknown as SessionId });
					try {
						const providerName =
							metrics.harness === "antigravity"
								? "Antigravity (ACP)"
								: metrics.harness === "mistral-vibe"
									? "Mistral Vibe (ACP)"
									: "ACP";
						await recorder.record(
							{
								id: `acp:${metrics.thing}:${metrics.turnId}`,
								session: metrics.thing as unknown as SessionId,
								conversation: "acp",
								turn: metrics.turnId,
								at: epochOf(metrics.at),
								provider: `acp:${metrics.harness}`,
								providerName,
								model: metrics.model,
								thinking: metrics.thinking,
								input: metrics.inputTokens,
								output: metrics.outputTokens,
								reasoning: 0,
								cacheRead: metrics.cachedTokens,
								cacheWrite: 0,
								costInput: 0,
								costOutput: 0,
								costCacheRead: 0,
								costCacheWrite: 0,
								costTotal: metrics.costUsd,
								costBilled: metrics.costUsd > 0,
								durationMs: metrics.durationMs,
								ttftMs: metrics.ttftMs,
								contextTokens: metrics.contextUsed,
								contextWindow: metrics.contextSize,
								stopReason: metrics.stopReason,
								toolMs: 0,
								toolCalls: metrics.toolCalls,
							},
							ctx,
						);
					} finally {
						recorder.release();
					}
				} catch {
					// Gracefully ignore when `stats` plugin is turned off.
				}
				return null;
			},
			resolveThisDevice: async (_args, ctx) => {
				try {
					const things = await ctx.get(Things, {});
					try {
						const pi = await things.pi({}, ctx);
						const list = await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" });
						try {
							const watch = await list.list.watch(ctx);
							try {
								return list.list.value.rows[0]?.thing ?? null;
							} finally {
								await watch.stop();
							}
						} finally {
							list.release();
						}
					} finally {
						things.release();
					}
				} catch {
					return null;
				}
			},
			verifyFolder: async ({ workspace, machine, folder, callerKind, callerId }, ctx) => {
				const trimmed = folder.trim();
				if (!trimmed) {
					throw invalid("args", "acp: folder must not be empty", {
						message: messages.message("errInvalidFolder"),
					});
				}
				const caller: Caller =
					callerKind === "person" && callerId
						? { kind: "person", person: callerId as PersonId }
						: callerKind === "agent" && callerId
							? { kind: "agent", session: callerId as import("@earendil-works/pi-roam/v1").SessionId }
							: { kind: "server" };

				// Fail CLOSED: never fall back to raw local `fs.stat` if MachineConnections,
				// ThisDevice, or `reachMachine` cannot authorize the folder!
				const keep = machinesReg.value;
				if (keep === undefined) {
					throw forbidden("acp: machine connection registry unavailable; refusing folder access", {
						message: messages.message("errInvalidFolder"),
					});
				}
				if (!machine) {
					throw forbidden("acp: target machine unresolved; refusing folder access", {
						message: messages.message("errInvalidFolder"),
					});
				}

				const things = await ctx.get(Things, {});
				try {
					const reach = await placeReachNow(
						things,
						{ workspace: workspace as WorkspaceId, machine: machine as MachineId },
						caller,
						ctx,
					);
					if (reach.kind === "none") {
						throw forbidden(reach.denial.text, { message: reach.denial.message });
					}
					const hostAt = await reachMachine(things, keep, workspace as WorkspaceId, machine as ThingId, ctx);
					if (hostAt === undefined) {
						throw forbidden(`acp: machine ${machine} could not be reached in workspace ${workspace}`, {
							message: messages.message("errInvalidFolder"),
						});
					}
					const resolved = await reachablePath(hostAt, reach, workspace as WorkspaceId, trimmed, ctx);
					if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
						throw invalid("args", `acp: folder "${resolved}" does not exist or is not a directory`, {
							message: messages.message("errInvalidFolder"),
						});
					}
					return resolved;
				} finally {
					things.release();
				}
			},
		};
	});

	/** Resolves the acting `PersonId` behind a call; returns `null` for `server` or unresolvable/shared agent sessions. */
	async function resolveActingPerson(caller: Caller, ctx: Ctx<PiRoamPrincipal>): Promise<PersonId | null> {
		if (caller.kind === "person") {
			return caller.person;
		}
		if (caller.kind === "agent") {
			const store = await ctx.get(AcpStore, {});
			try {
				const maker = await store.resolveSessionMaker({ sessionId: caller.session }, ctx);
				return maker ? (maker as PersonId) : null;
			} finally {
				store.release();
			}
		}
		// Never blindly trust `caller.kind === "server"` for personal Antigravity operations!
		return null;
	}

	/** Enforces strict single-owner policy whenever a provider is Antigravity (by harness, binary, or agentInfo). */
	async function assertAntigravityOwner(
		provider: StoredProviderRecord,
		caller: Caller,
		ctx: Ctx<PiRoamPrincipal>,
		forceAntigravity = false,
	): Promise<void> {
		const isAgy =
			forceAntigravity ||
			provider.harness === "antigravity" ||
			provider.info.isAntigravity ||
			isAntigravityBinary(provider.binaryPath);
		if (!isAgy) return;

		const actingPerson = await resolveActingPerson(caller, ctx);
		if (actingPerson === null || actingPerson !== provider.ownerPerson) {
			throw forbidden(
				`acp: personal Antigravity provider ${provider.thing} is restricted strictly to owner ${provider.ownerPerson}`,
				{ message: messages.message("errOwnerOnly") },
			);
		}
	}

	/** Creates a live post-initialize authorization gate so unprobed `custom` Antigravity wrappers cannot bypass owner rules. */
	function makeLiveAuthGate(
		provider: StoredProviderRecord,
		caller: Caller,
		ctx: Ctx<PiRoamPrincipal>,
	): AssertAuthorizedCallback {
		return async (detectedAntigravity) => {
			if (detectedAntigravity) {
				await assertAntigravityOwner(provider, caller, ctx, true);
			}
		};
	}

	/** Validates that the requested machine is This device; fails closed if unresolved or remote on Pi Roam 1.10.0. */
	async function resolveLocalMachine(requested: MachineId | undefined, ctx: Ctx<PiRoamPrincipal>): Promise<MachineId> {
		const bridge = await ctx.get(AcpHostBridge, {});
		let thisDevice: string | null = null;
		try {
			thisDevice = await bridge.resolveThisDevice({}, ctx);
		} finally {
			bridge.release();
		}
		if (!thisDevice) {
			throw forbidden("acp: This device machine could not be resolved; refusing operation", {
				message: messages.message("errInvalidFolder"),
			});
		}
		const resolvedLocal = thisDevice as MachineId;
		if (requested === undefined || requested === "" || requested === resolvedLocal) {
			return resolvedLocal;
		}
		try {
			const things = await ctx.get(Things, {});
			try {
				const kind = await things.kindOf({ thing: requested }, ctx);
				if (kind === ThisDevice.name) return requested;
			} finally {
				things.release();
			}
		} catch {
			// Fall through to remote refusal.
		}
		throw invalid(
			"args",
			`acp: remote machine ${requested} is not supported on Pi Roam 1.10.0 (MachineHost has no remote openProcess)`,
			{ message: messages.message("errRemoteUnsupported") },
		);
	}

	/** Reads an API key from Pi Roam `Secrets` (returns undefined if none or unavailable). */
	async function readProviderApiKey(
		provider: StoredProviderRecord,
		ctx: Ctx<PiRoamPrincipal>,
	): Promise<string | undefined> {
		if (!provider.apiKeyToken) return undefined;
		try {
			const secrets = await ctx.get(Secrets, {});
			try {
				return await withSecret(
					secrets,
					{ thing: provider.thing as ThingId, token: provider.apiKeyToken },
					(bytes) => DECODER.decode(bytes),
					ctx,
				);
			} finally {
				secrets.release();
			}
		} catch (err) {
			if (valueUnavailable(err)) return undefined;
			throw err;
		}
	}

	/** Stores a secret in Pi Roam `Secrets`, waiting briefly if the vault is still initializing on a brand-new Pi. */
	async function putSecretWithVaultWait(thing: ThingId, value: string, ctx: Ctx<PiRoamPrincipal>): Promise<string> {
		const bytes = ENCODER.encode(value);
		try {
			let lastError: unknown;
			for (let attempt = 0; attempt < 15; attempt++) {
				const secrets = await ctx.get(Secrets, {});
				try {
					return await secrets.put({ thing, value: bytes }, ctx);
				} catch (err) {
					lastError = err;
					const text = err instanceof Error ? err.message : String(err);
					if (/vault|no-vault|unavailable/i.test(text) && attempt < 14) {
						await sleep(150, ctx);
						continue;
					}
					throw err;
				} finally {
					secrets.release();
				}
			}
			throw lastError;
		} finally {
			bytes.fill(0);
		}
	}

	/** Builds runtime config for launching an ACP subprocess (injects Secrets API key only in memory). */
	async function buildRuntimeConfig(
		provider: StoredProviderRecord,
		ctx: Ctx<PiRoamPrincipal>,
	): Promise<ProviderRuntimeConfig> {
		const apiKey = await readProviderApiKey(provider, ctx);
		return {
			thing: provider.thing,
			harness: provider.harness,
			binaryPath: provider.binaryPath,
			profileDir: provider.profileDir,
			info: provider.info,
			apiKey,
		};
	}

	async function verifyFolderAccess(
		workspace: WorkspaceId,
		machine: MachineId,
		folder: string,
		caller: Caller,
		ctx: Ctx<PiRoamPrincipal>,
	): Promise<string> {
		const bridge = await ctx.get(AcpHostBridge, {});
		try {
			return await bridge.verifyFolder(
				{
					workspace,
					machine,
					folder,
					callerKind: caller.kind,
					...(caller.kind === "person"
						? { callerId: caller.person }
						: caller.kind === "agent"
							? { callerId: caller.session }
							: {}),
				},
				ctx,
			);
		} finally {
			bridge.release();
		}
	}

	/** Pushes session attention/touchedAt to Pi Roam's row facts for the Coding rail. */
	async function syncSessionFacts(
		sessionThing: AcpSessionId,
		state: AcpSessionState,
		ctx: Ctx<PiRoamPrincipal>,
	): Promise<void> {
		try {
			const things = await ctx.get(Things, {});
			try {
				const attention =
					state.status === "running"
						? "working"
						: state.status === "waiting_permission" || state.status === "waiting_elicitation"
							? "needs-you"
							: state.status === "error"
								? "failed"
								: "none";
				await setRowFacts(
					things,
					AcpSessionKind,
					{
						row: sessionThing,
						touchedAt: Date.now() as EpochMs,
						attention,
						summary: {
							harness: state.harness,
							model: state.model,
							status: state.status,
						},
					},
					ctx,
				);
			} finally {
				things.release();
			}
		} catch {
			// Best-effort rail metadata update.
		}
	}

	// --- AcpProviderKind ---
	thingServer(host, AcpProviderKind, {
		policy: { restrict: {} },
		making: async ({ thing, workspace, input, by }, ctx) => {
			if (by.kind !== "person") {
				throw forbidden("acp: only a person may create an ACP provider", {
					message: messages.message("errOwnerOnly"),
				});
			}

			const machine = await resolveLocalMachine(input.machine, ctx);
			const binaryPath = (input.binaryPath ?? "").trim() || defaultBinaryForHarness(input.harness);
			if (input.harness === "custom" && binaryPath === "") {
				throw invalid("args", "acp: custom provider requires binaryPath", {
					message: messages.message("errCustomBinaryRequired"),
				});
			}

			const bridge = await ctx.get(AcpHostBridge, {});
			let dataDir: string;
			try {
				dataDir = await bridge.dataDir({}, ctx);
			} finally {
				bridge.release();
			}

			const rawProfileDir =
				input.profileDir && input.profileDir.trim().length > 0
					? input.profileDir.trim()
					: path.join(dataDir, "acp", "profiles", thing);
			const canonicalProfileDir = canonicalizeProfileDir(rawProfileDir);
			const isAntigravity = input.harness === "antigravity" || isAntigravityBinary(binaryPath);

			const store = await ctx.get(AcpStore, {});
			try {
				await store.createProvider(
					{
						thing,
						workspace,
						ownerPerson: by.person,
						harness: input.harness,
						machine,
						binaryPath,
						profileDir: path.resolve(rawProfileDir),
						canonicalProfileDir,
						isAntigravity,
					},
					ctx,
				);
			} finally {
				store.release();
			}

			try {
				ensureIsolatedProfileDir(rawProfileDir);
			} catch (err) {
				// Clean up the provider row if directory validation failed (e.g., refusing `$HOME` or `/`).
				const cleanupStore = await ctx.get(AcpStore, {});
				try {
					await cleanupStore.deleteProvider({ thing }, ctx);
				} finally {
					cleanupStore.release();
				}
				throw invalid("args", err instanceof Error ? err.message : String(err));
			}
		},
		deleted: async (thing, ctx) => {
			await supervisor.stopLogin(thing);
			try {
				const secrets = await ctx.get(Secrets, {});
				try {
					await secrets.keepOnly({ thing }, ctx);
				} finally {
					secrets.release();
				}
			} catch {
				// Secrets plugin may not be loaded in isolated unit tests.
			}
			const store = await ctx.get(AcpStore, {});
			try {
				await store.deleteProvider({ thing }, ctx);
			} finally {
				store.release();
			}
		},
		implement: ({ thing, caller, self: objSelf }) => {
			const store = objSelf.get(AcpStore, {});
			objSelf.get(AcpHostBridge, {});
			const rowWatch = objSelf.liveQuery(store.providers.one, { thing }, { first: 1 });

			const loadOwnedProvider = async (ctx: Ctx<PiRoamPrincipal>): Promise<StoredProviderRecord> => {
				const rec = await store.getProvider({ thing }, ctx);
				if (!rec) {
					throw invalid("args", `acp: provider ${thing} not found`, {
						message: messages.message("errProviderNotFound"),
					});
				}
				await assertAntigravityOwner(rec, caller, ctx);
				return rec;
			};

			return {
				info: () => objSelf.derive([rowWatch], ([page]) => page.rows[0]?.info ?? emptyProviderInfo()),
				refreshModels: async (_args, ctx) => {
					const rec = await loadOwnedProvider(ctx);
					const runtimeCfg = await buildRuntimeConfig(rec, ctx);
					const probed = await supervisor.probeProvider(runtimeCfg, makeLiveAuthGate(rec, caller, ctx));
					return await store.updateProvider({ thing, info: probed }, ctx);
				},
				startLogin: async ({ method: methodOverride }, ctx) => {
					const rec = await loadOwnedProvider(ctx);
					const runtimeCfg = await buildRuntimeConfig(rec, ctx);
					const challenge = await supervisor.startLogin(runtimeCfg, methodOverride);
					// Persist ONLY sanitized status in SQLite (NEVER loginUrl or userCode!).
					const safeAuth = {
						status: challenge.status,
						method: challenge.method,
						detail: redactSecrets(challenge.detail),
						hasApiKey: rec.info.auth.hasApiKey,
						updatedAt: challenge.updatedAt,
					};
					await store.updateProvider({ thing, info: { ...rec.info, auth: safeAuth, updatedAt: Date.now() } }, ctx);
					return challenge;
				},
				getLoginChallenge: async (_args, ctx) => {
					const rec = await loadOwnedProvider(ctx);
					return supervisor.getLoginChallenge(thing, rec.info.auth);
				},
				completeLogin: async ({ code }, ctx) => {
					const rec = await loadOwnedProvider(ctx);
					const summary = await supervisor.completeLogin(thing, code, rec.info.auth.hasApiKey);
					await store.updateProvider({ thing, info: { ...rec.info, auth: summary, updatedAt: Date.now() } }, ctx);
					return summary;
				},
				setApiKey: async ({ apiKey }, ctx) => {
					const rec = await loadOwnedProvider(ctx);
					const token = await putSecretWithVaultWait(thing, apiKey.trim(), ctx);
					if (rec.apiKeyToken && rec.apiKeyToken !== token) {
						try {
							const secrets = await ctx.get(Secrets, {});
							try {
								await secrets.remove({ thing, token: rec.apiKeyToken }, ctx);
							} finally {
								secrets.release();
							}
						} catch {
							// Best-effort cleanup of replaced secret.
						}
					}
					const auth = {
						...rec.info.auth,
						status: "authenticated" as const,
						method: "api-key",
						detail: "API key stored securely in Pi Roam Secrets.",
						hasApiKey: true,
						updatedAt: Date.now(),
					};
					await store.updateProvider(
						{ thing, apiKeyToken: token, info: { ...rec.info, auth, updatedAt: Date.now() } },
						ctx,
					);
					return auth;
				},
				clearApiKey: async (_args, ctx) => {
					const rec = await loadOwnedProvider(ctx);
					if (rec.apiKeyToken) {
						try {
							const secrets = await ctx.get(Secrets, {});
							try {
								await secrets.remove({ thing, token: rec.apiKeyToken }, ctx);
							} finally {
								secrets.release();
							}
						} catch {
							// Ignore if already removed.
						}
					}
					const auth = {
						...rec.info.auth,
						status: "unauthenticated" as const,
						detail: "API key removed.",
						hasApiKey: false,
						updatedAt: Date.now(),
					};
					await store.updateProvider(
						{ thing, apiKeyToken: "", info: { ...rec.info, auth, updatedAt: Date.now() } },
						ctx,
					);
					return auth;
				},
				updateConfig: async ({ binaryPath }, ctx) => {
					const rec = await loadOwnedProvider(ctx);
					const nextBin = (binaryPath ?? "").trim() || defaultBinaryForHarness(rec.harness);
					const isAntigravity =
						rec.harness === "antigravity" || rec.info.isAntigravity || isAntigravityBinary(nextBin);
					return await store.updateProvider(
						{
							thing,
							binaryPath: nextBin,
							info: {
								...rec.info,
								binaryPath: nextBin,
								isAntigravity,
								updatedAt: Date.now(),
							},
						},
						ctx,
					);
				},
			};
		},
	});

	// --- AcpSessionKind ---
	thingServer(host, AcpSessionKind, {
		policy: { restrict: {} },
		making: async ({ thing, workspace, input, by }, ctx) => {
			const caller: Caller =
				by.kind === "person"
					? { kind: "person", person: by.person }
					: by.kind === "agent"
						? { kind: "agent", session: by.session }
						: { kind: "server" };

			const store = await ctx.get(AcpStore, {});
			try {
				const provider = await store.getProvider({ thing: input.providerId }, ctx);
				if (!provider) {
					throw invalid("args", `acp: provider ${input.providerId} not found`, {
						message: messages.message("errProviderNotFound"),
					});
				}

				const things = await ctx.get(Things, {});
				try {
					const answer = await things.answerOf(
						{ workspace, thing: input.providerId, callerKey: callerKeyOf(caller) },
						ctx,
					);
					if (answer === null) {
						throw forbidden(`acp: provider ${input.providerId} is not accessible in workspace ${workspace}`, {
							message: messages.message("errProviderNotFound"),
						});
					}
				} finally {
					things.release();
				}

				// Strict single-owner TOS enforcement for Antigravity providers!
				await assertAntigravityOwner(provider, caller, ctx);

				const machine = await resolveLocalMachine(provider.machine as MachineId, ctx);
				const resolvedFolder = await verifyFolderAccess(workspace, machine, input.folder, caller, ctx);

				await store.createSession(
					{
						thing,
						workspace,
						providerId: input.providerId,
						harness: provider.harness,
						folder: resolvedFolder,
						model: input.model ?? provider.info.models[0]?.id ?? "",
						thoughtLevel: input.thoughtLevel ?? "",
						mode: input.mode ?? provider.info.modes[0]?.id ?? "",
						models: provider.info.models,
						modes: provider.info.modes,
						configOptions: provider.info.configOptions,
						capabilities: provider.info.capabilities,
					},
					ctx,
				);
			} finally {
				store.release();
			}
		},
		deleted: async (thing, ctx) => {
			forget(thing);
			receipts.delete(thing);
			teams.get(thing)?.close();
			teams.delete(thing);
			await supervisor.closeSession(thing);
			const store = await ctx.get(AcpStore, {});
			try {
				await store.deleteSession({ thing }, ctx);
			} finally {
				store.release();
			}
		},
		implement: ({ thing, workspace, caller, self: objSelf }) => {
			const store = objSelf.get(AcpStore, {});
			const bridge = objSelf.get(AcpHostBridge, {});
			const revision = objSelf.writable(0);
			const refresh = () => revision.set(revision.value + 1);
			objSelf.open(
				async (ctx) => {
					const callbacks = observers.get(thing) ?? new Set<() => void>();
					callbacks.add(refresh);
					observers.set(thing, callbacks);
					// Keep SessionsTable.workspace in sync if this ACP session Thing was moved to another project.
					const existing = await store.getSession({ thing }, ctx).catch(() => null);
					if (existing && existing.workspace !== workspace) {
						await store.updateSessionWorkspace({ thing, workspace }, ctx).catch(() => {});
					}
					refresh();
				},
				() => {
					const callbacks = observers.get(thing);
					callbacks?.delete(refresh);
					if (!callbacks?.size) observers.delete(thing);
				},
			);
			const rowWatch = objSelf.liveQuery(store.sessions.one, { thing }, { first: 1 });

			const loadSessionAndProvider = async (
				ctx: Ctx<PiRoamPrincipal>,
				options?: { readonly skipOwnerCheck?: boolean; readonly verifyFolder?: boolean },
			): Promise<{
				readonly state: AcpSessionState;
				readonly provider: StoredProviderRecord;
				readonly runtimeCfg: ProviderRuntimeConfig;
				readonly liveGate: AssertAuthorizedCallback;
			}> => {
				const sessionRec = await store.getSession({ thing }, ctx);
				if (!sessionRec) {
					throw invalid("args", `acp: session ${thing} not found`);
				}
				const provider = await store.getProvider({ thing: sessionRec.providerId }, ctx);
				if (!provider) {
					throw invalid("args", `acp: provider ${sessionRec.providerId} not found`, {
						message: messages.message("errProviderNotFound"),
					});
				}
				const activeLocal = localTurns.get(thing);
				if (activeLocal) {
					if (options?.verifyFolder) throw forbidden("Wait for the local turn to finish.");
					if (caller.kind !== "person" || caller.person !== activeLocal.person)
						throw forbidden("Local turn restricted to owner.");
					await requirePrivateLocal(ctx, caller, workspace, thing, provider);
				}
				if (!options?.skipOwnerCheck) {
					await assertAntigravityOwner(provider, caller, ctx);
				}
				if (options?.verifyFolder) {
					const machine = await resolveLocalMachine(provider.machine as MachineId, ctx);
					if ((await verifyFolderAccess(workspace, machine, sessionRec.folder, caller, ctx)) !== sessionRec.folder)
						throw forbidden("Working directory changed. Review the location again.");
				}
				const runtimeCfg = await buildRuntimeConfig(provider, ctx);
				const liveGate = makeLiveAuthGate(provider, caller, ctx);
				return { state: sessionRec.session, provider, runtimeCfg, liveGate };
			};

			function localSnapshot(
				provider: StoredProviderRecord,
				state: AcpSessionState,
				selection: { names: readonly string[]; machineFile: boolean },
			) {
				const binary = localExecutable(provider);
				const access = {
					trustedLocal: true,
					enabled: true,
					names: selection.names,
					machineFile: selection.machineFile,
				};
				const mcp = access.names.length ? reviewSharedMcp(access) : { servers: [], digest: "" };
				const stable = JSON.stringify([
					thing,
					provider.thing,
					provider.ownerPerson,
					provider.machine,
					provider.canonicalProfileDir,
					provider.harness,
					provider.binaryPath,
					binary,
					state.folder,

					mcp.digest,
					access.machineFile,
				]);
				return {
					binary,
					access,
					mcp,
					stable,
					binding: JSON.stringify([stable, state.acpSessionId, state.updatedAt]),
				};
			}
			const handoffOwner = async (ctx: Ctx<PiRoamPrincipal>) => {
				const denied = () => forbidden("Only the signed-in ACP provider owner can send to a Pi thread.");
				if (
					caller.kind !== "person" ||
					ctx.principal?.kind !== "person" ||
					!ctx.principal.signIn ||
					ctx.principal.person !== caller.person
				)
					throw denied();
				const session = await store.getSession({ thing }, ctx);
				if (!session) throw denied();
				const provider = await store.getProvider({ thing: session.providerId }, ctx);
				if (provider?.ownerPerson !== caller.person) throw denied();
				return { thing, provider: session.providerId, person: caller.person, signIn: ctx.principal.signIn };
			};

			return {
				summary: () =>
					objSelf.derive([rowWatch], ([page]) => {
						const { harness, folder, model, status, updatedAt } = page.rows[0]?.session ?? emptySessionState();
						return { harness, folder, model, status, updatedAt };
					}),
				localMode: () =>
					objSelf.derive([revision], () => {
						const grant = grants.get(thing);
						return grant && caller.kind === "person" && caller.person === grant.person
							? { id: grant.id, names: grant.names }
							: null;
					}),
				session: () => objSelf.derive([rowWatch], ([page]) => page.rows[0]?.session ?? emptySessionState()),
				reviewExisting: async (input, ctx) => handoffs.review(ctx, await handoffOwner(ctx), input),
				sendExisting: async (input, ctx) => handoffs.send(ctx, await handoffOwner(ctx), input),
				handoff: async ({ target, text, folder, placement }, ctx) => {
					if (placement) {
						if (folder !== undefined) throw invalid("args", "Choose either Fleet or a host folder.");
						await handoffOwner(ctx);
					}
					if (caller.kind !== "person" || isAcp(target))
						throw forbidden("Choose a native Pi preset as the provider owner.");
					const { provider, state } = await loadSessionAndProvider(ctx);
					if (caller.person !== provider.ownerPerson)
						throw forbidden("Only the provider owner can start a Pi thread here.");
					let machine: MachineId | undefined;
					if (folder !== undefined) {
						if (folder !== state.folder)
							throw invalid("args", "The folder changed. Review the working folder again.");
						machine = await resolveLocalMachine(provider.machine as MachineId, ctx);
						if ((await verifyFolderAccess(workspace, machine, folder, caller, ctx)) !== folder)
							throw invalid("args", "Folder resolution changed; review the location.");
					}
					const child = await launch(
						ctx,
						workspace,
						`ACP handoff · ${target.alias}`,
						target.alias,
						text,
						state.folder,
						() => {},
						target,
						machine,
						placement,
					);
					return child.id;
				},
				disableLocal: async ({ id }, ctx) => {
					const { person } = await handoffOwner(ctx);
					const grant = grants.get(thing);
					if (grant?.person === person && grant.id === id) {
						forget(thing, grant);
						await supervisor.closeSession(thing).catch(() => {});
					}
					return null;
				},
				keepLocal: async (selection, ctx) => {
					const { person, signIn } = await handoffOwner(ctx);
					const { provider, state } = await loadSessionAndProvider(ctx, { verifyFolder: true });
					await requirePrivateLocal(ctx, caller, workspace, thing, provider);
					const saved = receipts.get(thing);
					const runtime = activeRuntimeHost?.();
					const { binding, stable } = localSnapshot(provider, state, selection);
					if (
						!runtime ||
						!saved ||
						saved.receipt !== selection.receipt ||
						saved.binding !== binding ||
						saved.signIn !== signIn ||
						saved.expires <= Date.now() ||
						grants.has(thing) ||
						prompting.has(thing) ||
						state.status !== "idle"
					)
						throw forbidden("Review local tools again.");
					receipts.delete(thing);
					const grant: LocalGrant = {
						id: randomUUID(),
						person,
						binding: stable,
						names: selection.names,
						machineFile: selection.machineFile,
						abort: new AbortController(),
					};
					let lost = false;
					try {
						await monitorGrant(
							runtime,
							workspace,
							thing,
							grant,
							(ctx) => ctx.get(AcpHostBridge, {}),
							() => {
								lost = true;
								forget(thing, grant);
							},
						);
						if (lost || grants.has(thing) || prompting.has(thing) || ctx.abortSignal?.aborted)
							throw forbidden("Local review changed.");
						grants.set(thing, grant);
						notify(thing);
						return null;
					} catch (err) {
						grant.abort.abort();
						throw err;
					}
				},
				localReview: async (selection, ctx) => {
					const { signIn } = await handoffOwner(ctx);
					const { provider, state } = await loadSessionAndProvider(ctx, { verifyFolder: true });
					await requirePrivateLocal(ctx, caller, workspace, thing, provider);
					if (
						prompting.has(thing) ||
						state.status !== "idle" ||
						(state.acpSessionId && !state.capabilities.loadSession && !state.capabilities.resumeSession)
					)
						throw invalid("args", "Select an idle, resumable ACP session.");
					const { binary, access, mcp, binding } = localSnapshot(provider, state, selection);
					const now = Date.now();
					for (const [id, r] of receipts) if (r.expires <= now) receipts.delete(id);
					const receipt = randomUUID();
					receipts.set(thing, { signIn, receipt, binding, expires: now + 300000 });
					return { binary: binary.bin, receipt, servers: mcp.servers, available: listSharedMcpNames(access) };
				},
				proposals: async () => {
					const group = teams.get(thing);
					if (!group || caller.kind !== "person" || caller.person !== group.person)
						return { active: false, children: [], pending: [] };
					return group.info();
				},
				decide: async ({ id, allow, target, requestId, placement }, ctx) => {
					const group = teams.get(thing);
					if (!group || caller.kind !== "person" || caller.person !== group.person)
						throw invalid("args", "No active delegation for this person.");
					if (!id && !allow) {
						group.close();
						return null;
					}
					const { state, provider } = await loadSessionAndProvider(ctx, {
						verifyFolder: allow && !localTurns.has(thing),
					});
					if (provider.ownerPerson !== caller.person) throw invalid("args", "Provider owner required.");
					if (allow && localTurns.has(thing))
						await verifyFolderAccess(
							workspace,
							await resolveLocalMachine(provider.machine as MachineId, ctx),
							state.folder,
							caller,
							ctx,
						);
					if (allow && placement) await handoffOwner(ctx);
					await group.decide(
						ctx,
						workspace,
						state.folder,
						id,
						allow,
						target,
						async (session, text) => {
							if (!requestId) throw invalid("args", "Review destination first.");
							const result = await handoffs.send(ctx, await handoffOwner(ctx), { session, text, requestId });
							if (result.status !== "accepted")
								throw invalid(
									"args",
									result.status === "denied"
										? "Send denied: review the destination and permissions again."
										: "Delivery unknown: check the destination before retrying.",
								);
							return JSON.stringify(result);
						},
						placement,
					);
					return null;
				},
				prompt: async ({ text, images, delegate, githubToken, local: once, threadLocal }, ctx) => {
					if (prompting.has(thing)) throw invalid("args", "A prompt is already in progress.");
					prompting.add(thing);
					let group: Delegation | undefined;
					let scopedGitHub = false;
					let stopWatch: (() => Promise<void>) | undefined;
					let roam: Awaited<ReturnType<typeof openLocalRoam>> | undefined;
					let turnRoamApi: Awaited<ReturnType<typeof openLocalRoamApi>> | undefined;
					let keepWarmLocal = false;
					try {
						const { state, runtimeCfg, liveGate, provider } = await loadSessionAndProvider(ctx, {
							verifyFolder: true,
						});
						let runtimeCfgForTurn = runtimeCfg;
						const grant = threadLocal ? grants.get(thing) : undefined;
						if (
							threadLocal &&
							(!grant ||
								grant.id !== threadLocal ||
								once ||
								caller.kind !== "person" ||
								caller.person !== grant.person)
						)
							throw forbidden("Local tools are off. Review again.");
						const local = grant ?? once;
						const canKeepWarmLocal = Boolean(grant && !once && !delegate && githubToken === undefined);
						let revoked = false;
						if (local) {
							if (githubToken !== undefined || caller.kind !== "person" || state.status !== "idle")
								throw forbidden("Local tools require a dedicated idle turn.");
							const saved = receipts.get(thing);
							if (
								!grant &&
								(!saved ||
									ctx.principal?.kind !== "person" ||
									saved.signIn !== ctx.principal.signIn ||
									saved.receipt !== once?.receipt ||
									saved.expires <= Date.now())
							)
								throw forbidden("Review local tools again.");
							if (!grant) receipts.delete(thing);
							const revoke = () => {
								revoked = true;
								warmLocalSessions.delete(thing);
								closeWarmRoamSocket(thing);
								group?.close();
								roam?.close();
								turnRoamApi?.close();
								void supervisor.closeSession(thing).catch(() => {});
							};
							stopWatch = await requirePrivateLocal(ctx, caller, workspace, thing, provider, revoke);
							localTurns.set(thing, { person: caller.person, revoke });
							const check = () => {
								try {
									const current = localSnapshot(provider, state, local);
									if (
										revoked ||
										(grant
											? grants.get(thing) !== grant || current.stable !== grant.binding
											: current.binding !== saved?.binding)
									)
										throw forbidden("Local approval revoked or configuration changed.");
								} catch (err) {
									if (grant) forget(thing, grant);
									throw err;
								}
							};
							check();
							const warm = warmLocalSessions.get(thing);
							const reuseWarm =
								canKeepWarmLocal &&
								grant !== undefined &&
								warm?.grantId === grant.id &&
								warm.binding === grant.binding &&
								supervisor.hasActiveProcess(thing);
							if (!reuseWarm) {
								warmLocalSessions.delete(thing);
								closeWarmRoamSocket(thing);
								await supervisor.closeSession(thing);
							}
							const { binary, mcp, access } = localSnapshot(provider, state, local);
							let roamSocketPath: string | undefined;
							if (!delegate) {
								const existingWarmSock = grant ? warmLocalRoamSockets.get(thing) : undefined;
								if (reuseWarm && existingWarmSock && existingWarmSock.grantId === grant?.id) {
									roamSocketPath = existingWarmSock.socketPath;
								} else {
									closeWarmRoamSocket(thing);
									const ownerPerson = caller.person;
									const ownerName =
										ctx.principal?.kind === "person" && ctx.principal.name ? ctx.principal.name : "Owner";
									const liveSocket = await openLocalRoamApi({
										check,
										dispatch: async (req) => {
											const rtHost = activeRuntimeHost?.();
											if (!rtHost) {
												return {
													status: 503,
													contentType: "application/json; charset=utf-8",
													body: JSON.stringify({
														ok: false,
														error: { code: "server_unavailable", message: "Server runtime unavailable." },
													}),
													requestId: randomUUID(),
												};
											}
											return await rtHost.root(async (bgCtx) => {
												let localBridge:
													| import("@earendil-works/pi-roam/v1").Reference<typeof RoamLocalBridge>
													| undefined;
												try {
													localBridge = await bgCtx.get(RoamLocalBridge, {}, { readyTimeout: 250 });
												} catch {
													return {
														status: 503,
														contentType: "application/json; charset=utf-8",
														body: JSON.stringify({
															ok: false,
															error: {
																code: "roam_api_disabled",
																message: "Enable the roam-api plugin to use local roam commands.",
															},
														}),
														requestId: randomUUID(),
													};
												}
												try {
													return await localBridge.dispatch(
														{
															person: ownerPerson,
															personName: ownerName,
															method: req.method,
															subPath: req.subPath,
															query: req.query,
															...(req.body !== undefined ? { body: req.body } : {}),
															scopes: [...ALL_API_SCOPES],
														},
														bgCtx,
													);
												} finally {
													localBridge.release();
												}
											}, BACKGROUND_CONTEXT);
										},
									});
									roamSocketPath = liveSocket.socketPath;
									if (canKeepWarmLocal && grant) {
										warmLocalRoamSockets.set(thing, {
											grantId: grant.id,
											socketPath: liveSocket.socketPath,
											close: liveSocket.close,
										});
									} else {
										turnRoamApi = liveSocket;
									}
								}
							}
							runtimeCfgForTurn = {
								...runtimeCfg,
								binaryPath: binary.bin,
								local: {
									check,
									...(roamSocketPath ? { roamSocket: roamSocketPath } : {}),
									...(canKeepWarmLocal && grant ? { grantId: grant.id, binding: grant.binding } : {}),
								},
								mcpServers: local.names.length ? resolveSharedMcp(access, mcp.digest) : [],
							};
						} else if (warmLocalSessions.has(thing)) {
							warmLocalSessions.delete(thing);
							closeWarmRoamSocket(thing);
							await supervisor.closeSession(thing);
						}

						if (githubToken !== undefined) {
							if (
								caller.kind !== "person" ||
								caller.person !== provider.ownerPerson ||
								provider.harness === "custom"
							)
								throw forbidden("Only the signed-in owner of a supported provider can use GitHub for a turn.");
							if (
								delegate ||
								state.status !== "idle" ||
								(state.acpSessionId && !state.capabilities.resumeSession && !state.capabilities.loadSession)
							)
								throw invalid("args", "GitHub needs an idle, resumable session with delegation off.");
							if (!/^github_pat_[a-zA-Z0-9_]{20,240}$/.test(githubToken) || text.includes(githubToken))
								throw invalid("args", "Expected a dedicated fine-grained GitHub token.");
							await supervisor.closeSession(thing);
							scopedGitHub = true;
							runtimeCfgForTurn = { ...runtimeCfg, githubToken };
						}

						if (delegate) {
							if (
								caller.kind !== "person" ||
								caller.person !== provider.ownerPerson ||
								provider.harness === "custom"
							)
								throw invalid(
									"args",
									"Delegation is only available to the signed-in owner of a supported provider.",
								);
							if (
								state.status !== "idle" ||
								(state.acpSessionId && !state.capabilities.resumeSession && !state.capabilities.loadSession)
							)
								throw invalid("args", "Start a fresh idle session with a client that supports MCP and resume.");
							const existing = teams.get(thing);
							group = existing?.person === caller.person ? existing : new Delegation(caller.person);
							teams.set(thing, group);
							// Standard ACP negotiates MCP servers only on session/new or resume/load.
							await supervisor.closeSession(thing);
							const proposal = await group.open();
							if (local) roam = await openLocalRoam(group.localRequest());
							runtimeCfgForTurn = {
								...runtimeCfgForTurn,
								...(roam && runtimeCfgForTurn.local
									? { local: { ...runtimeCfgForTurn.local, bin: roam.bin } }
									: {}),
								mcpServers: [proposal, ...(runtimeCfgForTurn.mcpServers ?? [])],
							};
						}
						const next = await supervisor.prompt(
							thing,
							runtimeCfgForTurn,
							state,
							text,
							liveGate,
							async (metrics) => {
								const rtHost = activeRuntimeHost?.();
								if (rtHost) {
									await rtHost
										.root(async (bgCtx) => {
											const bgBridge = await bgCtx.get(AcpHostBridge, {});
											try {
												await bgBridge.recordStats(metrics, bgCtx);
											} finally {
												bgBridge.release();
											}
										}, BACKGROUND_CONTEXT)
										.catch(() => {});
								} else {
									await bridge.recordStats(metrics, ctx);
								}
							},
							images,
						);
						await syncSessionFacts(thing, next, ctx);
						if (canKeepWarmLocal && grant && !revoked && grants.get(thing) === grant && next.status === "idle") {
							warmLocalSessions.set(thing, { grantId: grant.id, binding: grant.binding });
							keepWarmLocal = true;
						} else {
							warmLocalSessions.delete(thing);
						}
						const last = next.transcript.at(-1);
						if (
							next.status === "idle" &&
							last?.role === "assistant" &&
							last.status === "done" &&
							last.tools.length > 0
						) {
							void captureGitCheckpoint(state.folder)
								.then(async (captured) => {
									if (!captured) return;
									const label =
										`${last.tools.length} tool${last.tools.length > 1 ? "s" : ""} · ${last.tools[0]?.title || last.tools[0]?.kind || "edit"}`.slice(
											0,
											200,
										);
									await store.addCheckpoint(
										{
											id: randomUUID(),
											thing,
											at: Date.now(),
											folder: captured.folder,
											treeHash: captured.treeHash,
											headRef: captured.headRef,
											label,
										},
										BACKGROUND_CONTEXT,
									);
								})
								.catch(() => {});
						}
						if (
							caller.kind === "person" &&
							next.status === "idle" &&
							last?.role === "assistant" &&
							last.status === "done" &&
							last.id !== state.transcript.at(-1)?.id
						) {
							try {
								const hook = await ctx.get(AcpSmartHook, {}, { readyTimeout: 100 });
								try {
									await hook.completed({ person: caller.person, id: thing, revision: last.id }, ctx);
								} finally {
									hook.release();
								}
							} catch {
								// Optional integration; never turn a completed prompt into a failure.
							}
						}
						return next;
					} finally {
						try {
							if (group || scopedGitHub || (stopWatch && !keepWarmLocal)) {
								warmLocalSessions.delete(thing);
								closeWarmRoamSocket(thing);
								roam?.close();
								turnRoamApi?.close();
								group?.close();
								await supervisor.closeSession(thing);
							} else {
								turnRoamApi?.close();
							}
						} finally {
							localTurns.delete(thing);
							prompting.delete(thing);
							await stopWatch?.();
						}
					}
				},
				// Keep `cancel` open to anyone with the session's `stop` tick (no owner block!).
				cancel: async (_args, ctx) => {
					const sessionRec = await store.getSession({ thing }, ctx);
					if (!sessionRec) {
						throw invalid("args", `acp: session ${thing} not found`);
					}
					warmLocalSessions.delete(thing);
					closeWarmRoamSocket(thing);
					teams.get(thing)?.close();
					localTurns.get(thing)?.revoke();
					const next = await supervisor.cancel(thing, sessionRec.session);
					await syncSessionFacts(thing, next, ctx);
					return next;
				},
				respondPermission: async ({ requestId, outcome, optionId, answer }, ctx) => {
					await loadSessionAndProvider(ctx);
					if (outcome === "selected" && (!optionId || optionId.trim() === "")) {
						throw invalid("args", "acp: optionId is required when outcome is selected");
					}
					const next = await supervisor.respondPermission(
						thing,
						requestId,
						outcome === "selected"
							? { outcome: "selected", optionId: optionId!, ...(answer !== undefined ? { answer } : {}) }
							: { outcome: "cancelled" },
					);
					await syncSessionFacts(thing, next, ctx);
					return next;
				},
				respondElicitation: async ({ requestId, action, content }, ctx) => {
					await loadSessionAndProvider(ctx);
					const next = await supervisor.respondElicitation(thing, requestId, {
						action,
						...(content !== undefined ? { content } : {}),
					});
					await syncSessionFacts(thing, next, ctx);
					return next;
				},
				setModel: async ({ model }, ctx) => {
					const { state, runtimeCfg, liveGate } = await loadSessionAndProvider(ctx, { verifyFolder: true });
					const next = await supervisor.setModel(thing, runtimeCfg, state, model, liveGate);
					await syncSessionFacts(thing, next, ctx);
					return next;
				},
				setMode: async ({ mode }, ctx) => {
					const { state, runtimeCfg, liveGate } = await loadSessionAndProvider(ctx, { verifyFolder: true });
					const next = await supervisor.setMode(thing, runtimeCfg, state, mode, liveGate);
					await syncSessionFacts(thing, next, ctx);
					return next;
				},
				setOption: async ({ configId, value }, ctx) => {
					const { state, runtimeCfg, liveGate } = await loadSessionAndProvider(ctx, { verifyFolder: true });
					const next = await supervisor.setOption(thing, runtimeCfg, state, configId, value, liveGate);
					await syncSessionFacts(thing, next, ctx);
					return next;
				},
				refreshModels: async (_args, ctx) => {
					const { state, provider, runtimeCfg, liveGate } = await loadSessionAndProvider(ctx, {
						verifyFolder: true,
					});
					const probed = await supervisor.probeProvider(runtimeCfg, liveGate);
					await store.updateProvider({ thing: provider.thing, info: probed }, ctx);
					const updated: AcpSessionState = {
						...state,
						models: probed.models.length > 0 ? probed.models : state.models,
						modes: probed.modes.length > 0 ? probed.modes : state.modes,
						configOptions: probed.configOptions.length > 0 ? probed.configOptions : state.configOptions,
						capabilities: probed.capabilities,
						updatedAt: Date.now(),
					};
					return await store.saveSession({ thing, session: updated }, ctx);
				},
				resume: async (_args, ctx) => {
					const { state, runtimeCfg, liveGate } = await loadSessionAndProvider(ctx, { verifyFolder: true });
					const next = await supervisor.ensureSession(thing, runtimeCfg, state, liveGate);
					await syncSessionFacts(thing, next, ctx);
					return next;
				},
				fork: async (_args, ctx) => {
					const { state, runtimeCfg, liveGate } = await loadSessionAndProvider(ctx, { verifyFolder: true });
					const forked = await supervisor.fork(thing, runtimeCfg, state, liveGate);
					// Create a real new acp.session Thing in the same workspace seeded with the forked acpSessionId & transcript.
					const ws = await ctx.get(Workspace, { workspace });
					let forkedThing: ThingId | undefined;
					try {
						if (ws.makeThing) {
							const things = await ctx.get(Things, {});
							let baseName = "ACP Session";
							try {
								baseName = (await things.nameOf({ thing }, ctx)) ?? baseName;
							} finally {
								things.release();
							}
							const made = await ws.makeThing(
								{
									kind: AcpSessionKind.name,
									name: `${baseName} (fork)`.slice(0, 120),
									input: {
										providerId: state.providerId,
										folder: state.folder,
										...(state.model ? { model: state.model } : {}),
										...(state.thoughtLevel ? { thoughtLevel: state.thoughtLevel } : {}),
									},
								},
								ctx,
							);
							const createdId = made.thing as AcpSessionId;
							forkedThing = createdId;
							const seeded: AcpSessionState = {
								...state,
								acpSessionId: forked.acpSessionId,
								status: "idle",
								retryMessage: "",
								error: "",
								pendingPermission: null,
								pendingElicitation: null,
								updatedAt: Date.now(),
							};
							await store.saveSession({ thing: createdId, session: seeded }, ctx);
							await syncSessionFacts(createdId, seeded, ctx).catch(() => {});
						}
					} finally {
						ws.release();
					}
					return {
						acpSessionId: forked.acpSessionId,
						...(forkedThing ? { thing: forkedThing, workspace } : {}),
					};
				},
				listCheckpoints: async ({ limit }, ctx) => {
					await loadSessionAndProvider(ctx);
					return await store.listCheckpoints({ thing, ...(limit !== undefined ? { limit } : {}) }, ctx);
				},
				createCheckpoint: async ({ label }, ctx) => {
					const { state } = await loadSessionAndProvider(ctx, { verifyFolder: true });
					const captured = await captureGitCheckpoint(state.folder);
					if (!captured) return null;
					return await store.addCheckpoint(
						{
							id: randomUUID(),
							thing,
							at: Date.now(),
							folder: captured.folder,
							treeHash: captured.treeHash,
							headRef: captured.headRef,
							label: (label?.trim() || "Manual checkpoint").slice(0, 200),
						},
						ctx,
					);
				},
				restoreCheckpoint: async ({ id }, ctx) => {
					const { state } = await loadSessionAndProvider(ctx, { verifyFolder: true });
					const all = await store.listCheckpoints({ thing, limit: 100 }, ctx);
					const found = all.find((cp) => cp.id === id);
					if (!found) throw invalid("args", "acp: checkpoint not found");
					await restoreGitCheckpoint(state.folder, found.treeHash);
					return found;
				},
			};
		},
	});
});
