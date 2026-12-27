// Core server-side coordinator (`InstaboxAccess`) for `fleet.instabox`:
// - Serialized per-machine async lock (preventing concurrent wake races and ensuring single-flight resume/start).
// - Strictly passive `preparePassive()` (NEVER wakes paused/stopped/quarantined VMs; caches SSH token & 0600 config
//   per `(machine, generation)` until near expiry, requests `{ background: true, ttlSeconds: 3600 }` and verifies
//   `backgroundActive === true`, populates per-machine `known_hosts` from `connection-info` `hostTrust`).
// - Authorized `acquireWorkLease()` / `releaseWorkLease()` for worker `beforeTool` / `afterTool` hooks with periodic
//   lease renewal (~120s for 300s TTL) and crash-safe startup reconciliation of `activeLeaseCount`.
// - Owner-only lifecycle mutations (`create`, `wake`, `pause`, `refresh`, `bindSession`, `settle`, `reopen`,
//   `verifyCleanup`, `requestDelete`) + Secrets vault API key management + fenced fail-closed deletion gate.

import { join } from "node:path";
import {
	arr,
	BACKGROUND_CONTEXT,
	bool,
	type Caller,
	ChordError,
	type Context,
	type Ctx,
	callerKeyOf,
	type FacetHost,
	forbidden,
	int,
	invalid,
	keyed,
	method,
	NO_THING,
	nul,
	obj,
	opt,
	type PersonId,
	type PiRoamPrincipal,
	Problem,
	type Reference,
	ShareList,
	str,
	union,
	until,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import {
	Connection,
	OneThing,
	OwnerAccess,
	piEnvDaemons,
	RemoteExecutionEnv,
	ServerRuntime,
	sshConnection,
	WorkspaceKindOf,
} from "@earendil-works/pi-roam/v1/server";
import { reconnectMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { verifyWorkspaceClean } from "./cleanup.ts";
import { InstaboxApiError, InstaboxClient, probeCliAuth } from "./client.ts";
import {
	type CleanupCheckResult,
	CleanupCheckResult as CleanupCheckResultSchema,
	CloudState,
	type DeleteResult,
	DeleteResult as DeleteResultSchema,
	InstaboxControllerKind,
	InstaboxMachineId,
	InstaboxMachineInput,
	SettleResult,
} from "./contract.ts";
import { messages } from "./messages.ts";
import {
	CliAuthStatus,
	ControllerConfigPatch,
	type ControllerConfigView,
	ControllerConfigView as ControllerConfigViewSchema,
	DEFAULT_WORKSPACE_DIR,
	InstaboxTarget,
	JournalRowView,
	SHARED_MULTI_SESSION,
	TURN_WAKE_TOOL,
	WorkLeaseGrant,
} from "./own.ts";
import { instaboxPlugin } from "./plugin.ts";
import { asAuthMode, asCloudState, InstaboxStore, type StoredController, type StoredMachineRow } from "./store.ts";
import {
	filesOf,
	openInstaboxConnection,
	removeRestrictedSshConfig,
	resolveHostTrustKnownHosts,
	scrubSecrets,
	writeRestrictedSshConfig,
} from "./transport/launcher.ts";

/** Active lease tracking in server memory (with periodic renewal handle). */
type ActiveLease = {
	readonly taskId: string;
	readonly sessionId: string;
	readonly toolName: string;
	readonly acquiredAt: number;
	renewalTimer?: ReturnType<typeof setInterval>;
};

/** Cached SSH launcher config & known_hosts per `(machine, generation)` to avoid token/connection churn. */
type CachedSshEntry = {
	readonly generation: number;
	readonly cloudMachineId: string;
	readonly configFile: string;
	readonly alias: string;
	readonly knownHostsFile: string;
	readonly tempKnownHostsFile?: string;
	readonly hostKeyAlias: string;
	readonly expiresAtMs: number;
	readonly tokenForScrub: string;
};

/** Default TTL sent to `PUT /v1/machines/{id}/activity-leases/{taskId}` (5 minutes). */
const DEFAULT_LEASE_TTL_SECONDS = 300;

/** Default periodic renewal interval for active leases (2 minutes for 5-minute TTL). */
const DEFAULT_LEASE_RENEWAL_MS = 120_000;

/** Passive SSH token TTL requested from InstaBox (`{ background: true, ttlSeconds: 3600 }`). */
const PASSIVE_SSH_TOKEN_TTL_SECONDS = 3_600;

/** Refresh cached SSH config 60s before token expiry. */
const SSH_CACHE_EXPIRY_MARGIN_MS = 60_000;

/** Returns the lease renewal interval in ms (overridable in tests via `FLEET_INSTABOX_LEASE_RENEWAL_MS`). */
function leaseRenewalIntervalMs(): number {
	const raw = process.env.FLEET_INSTABOX_LEASE_RENEWAL_MS;
	if (!raw) return DEFAULT_LEASE_RENEWAL_MS;
	const parsed = Number.parseInt(raw, 10);
	return !Number.isNaN(parsed) && parsed >= 10 ? parsed : DEFAULT_LEASE_RENEWAL_MS;
}

/** Each machine's last connection/API problem (in-memory only, cleared on success). */
const Problems = instaboxPlugin.document("problems", {
	schema: obj({ problem: union([Problem, nul()]) }),
	version: 1,
	keyed: true,
	persist: false,
	initial: () => ({ problem: null }),
});

/** Local coordinator service for `fleet.instabox`. */
export const InstaboxAccess = instaboxPlugin.local("access", {
	version: 1,
	params: {},
	members: {
		problems: keyed(obj({ problem: union([Problem, nul()]) })),
		create: method(
			obj({ machine: InstaboxMachineId, input: InstaboxMachineInput, idempotencyKey: opt(str()) }),
			nul(),
		),
		wake: method(obj({ machine: InstaboxMachineId, ifSleeping: opt(bool()) }), CloudState),
		pause: method(obj({ machine: InstaboxMachineId }), CloudState),
		refresh: method(obj({ machine: InstaboxMachineId }), CloudState),
		bindSession: method(obj({ machine: InstaboxMachineId, sessionId: str() }), str()),
		settle: method(obj({ machine: InstaboxMachineId, gracePeriodMs: opt(int()) }), SettleResult),
		reopen: method(obj({ machine: InstaboxMachineId }), CloudState),
		verifyCleanup: method(obj({ machine: InstaboxMachineId }), CleanupCheckResultSchema),
		requestDelete: method(obj({ machine: InstaboxMachineId, confirmMachineId: opt(str()) }), DeleteResultSchema),
		preparePassive: method(obj({ machine: InstaboxMachineId, sessionId: opt(str()) }), InstaboxTarget),
		acquireWorkLease: method(
			obj({
				machine: InstaboxMachineId,
				sessionId: str(),
				taskId: str(),
				toolName: str(),
			}),
			WorkLeaseGrant,
		),
		releaseWorkLease: method(obj({ machine: InstaboxMachineId, taskId: str() }), nul()),
		reportProblem: method(obj({ machine: InstaboxMachineId, problem: union([Problem, nul()]) }), nul()),
		handleDeleted: method(obj({ machine: InstaboxMachineId }), nul()),
		configure: method(obj({ patch: ControllerConfigPatch }), ControllerConfigViewSchema),
		setApiKey: method(obj({ apiKey: str() }), bool()),
		clearApiKey: method(undefined, bool()),
		checkCliAuth: method(undefined, CliAuthStatus),
		journalForMachine: method(obj({ cloudMachineId: str() }), arr(JournalRowView)),
	},
});

/** Verifies caller is the Pi owner (or trusted server code); throws `forbidden` otherwise. */
export async function requireOwner(caller: Caller, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	if (caller.kind === "server") return;
	if (caller.kind === "person") {
		const access = await ctx.get(OwnerAccess, { callerKey: callerKeyOf(caller) });
		if (access.owner.value) return;
	}
	throw forbidden("fleet.instabox: only the Pi owner may perform this action", {
		message: messages.message("ownerOnly"),
	});
}

/**
 * Verifies caller is the Pi owner, trusted server code, OR an exclusive single-person session agent
 * owned solely by the Pi owner (zero shared people/groups). Returns the verified owner's `PersonId`
 * when called by a person or exclusive owner agent.
 */
export async function requireOwnerOrExclusiveOwnerAgent(
	caller: Caller,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<PersonId | undefined> {
	if (caller.kind === "server") return undefined;
	if (caller.kind === "person") {
		const access = await ctx.get(OwnerAccess, { callerKey: callerKeyOf(caller) });
		if (access.owner.value) return caller.person;
	} else if (caller.kind === "agent") {
		const kindRef = await ctx.get(WorkspaceKindOf, { workspace: caller.session });
		if (kindRef.kind.value !== SessionWorkspace.name) {
			throw forbidden("fleet.instabox: only the Pi owner's exclusive sessions may perform this action", {
				message: messages.message("ownerOnly"),
			});
		}
		const shares = await ctx.get(ShareList, { workspace: caller.session, thing: NO_THING });
		const watch = await shares.list.watch(ctx);
		try {
			const others = watch.value.rows.filter(
				({ party }) => party.kind !== "agent" || party.session !== caller.session,
			);
			const sole = others[0];
			if (
				others.length === 1 &&
				sole?.rowHere &&
				sole.party.kind === "person" &&
				sole.by.kind === "system" &&
				(sole.by.as === "maker" || (sole.owner && sole.by.as === "owner"))
			) {
				const access = await ctx.get(OwnerAccess, {
					callerKey: callerKeyOf({ kind: "person", person: sole.party.person }),
				});
				if (access.owner.value) return sole.party.person;
			}
		} finally {
			await watch.stop();
		}
	}
	throw forbidden("fleet.instabox: only the Pi owner may perform this action", {
		message: messages.message("ownerOnly"),
	});
}

/** Projects stored controller config to the secret-free view returned to UI/clients. */
export function controllerViewOf(stored: StoredController): ControllerConfigView {
	return {
		apiBaseUrl: stored.apiBaseUrl,
		authMode: asAuthMode(stored.authMode),
		hasApiKey: stored.apiKeyToken.length > 0,
		cliAuthenticated: stored.cliAuthenticated,
		cliUser: stored.cliUser,
		defaultTemplate: stored.defaultTemplate,
		defaultSnapshotId: stored.defaultSnapshotId,
		defaultAutoSuspendSeconds: stored.defaultAutoSuspendSeconds,
		githubSecret: stored.githubSecret ?? false,
		deletionArmed: stored.deletionArmed,
		deleteGracePeriodMs: stored.deleteGracePeriodMs,
		sshGatewayHost: stored.sshGatewayHost,
		sshGatewayPort: stored.sshGatewayPort,
		sshKnownHostsFile: stored.sshKnownHostsFile,
		launcherCommand: [...stored.launcherCommand],
		launcherWorkspaceRoot: stored.launcherWorkspaceRoot,
		vmBoundTools: [...stored.vmBoundTools],
	};
}

/** Serves `InstaboxAccess` on `host`. */
export function serveAccess(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(InstaboxAccess, (_params, self) => {
		const store = self.get(InstaboxStore, {});
		const secrets = self.get(Secrets, {});
		const serverRuntime = self.registry(ServerRuntime);
		const controllerAnchor = self.get(OneThing, { kind: InstaboxControllerKind.name });
		const problems = self.document(Problems);

		/** Per-machine promise queue enforcing strict single-flight locking. */
		const locks = new Map<string, Promise<void>>();
		/** Active work leases in memory keyed by `machine -> (taskId -> lease)`. */
		const activeLeases = new Map<string, Map<string, ActiveLease>>();
		/** Cached SSH config + known_hosts keyed by `machine` for reuse across concurrent lookups. */
		const sshCache = new Map<string, CachedSshEntry>();
		/** In-flight single-flight SSH target preparation promise per machine (prevents concurrent token churn). */
		const sshInflight = new Map<string, Promise<CachedSshEntry>>();

		const runtimeDir = () => join(serverRuntime.value.dataDir, "fleet-instabox");

		self.open(
			async (ctx) => {
				// Crash-safe reconciliation: reset any stale non-zero activeLeaseCount left by a prior server process.
				await store.reconcileLeasesOnStartup(ctx).catch(() => {});
				return true;
			},
			() => {
				for (const leases of activeLeases.values()) {
					for (const lease of leases.values()) {
						if (lease.renewalTimer !== undefined) clearInterval(lease.renewalTimer);
					}
				}
				activeLeases.clear();
				for (const entry of sshCache.values()) {
					void removeRestrictedSshConfig(entry.configFile);
					void removeRestrictedSshConfig(entry.tempKnownHostsFile);
				}
				sshCache.clear();
				sshInflight.clear();
			},
		);

		async function withMachineLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
			const prev = locks.get(key) ?? Promise.resolve();
			let release!: () => void;
			const next = new Promise<void>((resolve) => {
				release = resolve;
			});
			const chain = prev.then(() => next);
			locks.set(key, chain);
			await prev;
			try {
				return await fn();
			} finally {
				release();
				if (locks.get(key) === chain) locks.delete(key);
			}
		}

		function clearLeaseTimersForMachine(machine: string): void {
			const leases = activeLeases.get(machine);
			if (!leases) return;
			for (const lease of leases.values()) {
				if (lease.renewalTimer !== undefined) clearInterval(lease.renewalTimer);
			}
			activeLeases.delete(machine);
		}

		async function clearCachedSsh(machine: string): Promise<void> {
			sshInflight.delete(machine);
			const cached = sshCache.get(machine);
			if (cached === undefined) return;
			sshCache.delete(machine);
			await removeRestrictedSshConfig(cached.configFile);
			await removeRestrictedSshConfig(cached.tempKnownHostsFile);
		}

		function activeScrubTokens(machine: string): string[] {
			const cached = sshCache.get(machine);
			return cached?.tokenForScrub ? [cached.tokenForScrub] : [];
		}

		async function setProblem(machine: InstaboxMachineId, problem: Problem | null, ctx: Context): Promise<void> {
			await problems.change(
				machine,
				(draft) => {
					draft.problem = problem;
				},
				ctx,
			);
		}

		/** Waits until the seeded controller anchor thing exists (needed for Secrets vault binding on fresh Pi). */
		async function anchorThingId(ctx: Context): Promise<string> {
			if (controllerAnchor.thing.value === "") {
				await until(controllerAnchor.thing, (id) => id !== "", ctx);
			}
			return controllerAnchor.thing.value;
		}

		/** Runs `fn` with an `InstaboxClient` whose API key (if stored in Vault) is zeroed right after use. */
		async function withClient<T>(
			ctx: Context,
			fn: (client: InstaboxClient, cfg: StoredController) => Promise<T>,
		): Promise<T> {
			const cfg = store.controller.value;
			if (cfg.apiKeyToken !== "") {
				const thing = await anchorThingId(ctx);
				return withSecret(
					secrets,
					{ thing: thing as never, token: cfg.apiKeyToken },
					(bytes) => {
						const apiKey = new TextDecoder().decode(bytes);
						const client = new InstaboxClient({
							apiBaseUrl: cfg.apiBaseUrl,
							authMode: asAuthMode(cfg.authMode),
							apiKey,
						});
						return fn(client, cfg);
					},
					ctx,
				);
			}
			const client = new InstaboxClient({
				apiBaseUrl: cfg.apiBaseUrl,
				authMode: asAuthMode(cfg.authMode),
			});
			return fn(client, cfg);
		}

		/** Stores a secret into Pi's Secrets vault, waiting briefly if a fresh Pi's vault is still seeding. */
		async function putVaultSecret(
			secretsRef: Reference<typeof Secrets>,
			thing: string,
			bytes: Uint8Array,
			ctx: Context,
		): Promise<string> {
			for (let attempt = 0; attempt < 25; attempt++) {
				try {
					return await secretsRef.put({ thing: thing as never, value: bytes }, ctx);
				} catch (error) {
					const msg = error instanceof Error ? error.message : String(error);
					const retryable = msg.includes("vault-failed") || msg.includes("vault");
					if (!retryable || attempt === 24) throw error;
					await new Promise((r) => setTimeout(r, 150));
				}
			}
			throw new Error("fleet.instabox: timed out waiting for Pi Secrets vault");
		}

		async function requireRow(machine: InstaboxMachineId, ctx: Context): Promise<StoredMachineRow> {
			const row = await store.getMachine({ thing: machine }, ctx);
			if (row === null || row.orphaned) {
				throw invalid("args", `fleet.instabox: machine ${machine} not found`, {
					message: messages.message("machineMissing"),
				});
			}
			return row;
		}

		/** Wakes a machine via `/start` (when `stopped`) or `/resume` (when `suspended`/other), with `Idempotency-Key`. */
		async function wakeCloudMachine(row: StoredMachineRow, idempotencyKey: string, ctx: Context) {
			return withClient(ctx, (client) =>
				row.cloudState === "stopped"
					? client.startMachine(row.cloudMachineId, idempotencyKey, ctx.abortSignal)
					: client.resumeMachine(row.cloudMachineId, idempotencyKey, ctx.abortSignal),
			);
		}

		/**
		 * Builds or reuses a cached passive transport descriptor for an ALREADY-RUNNING machine (never wakes!).
		 * Concurrent calls for the same `(machine, generation)` share ONE minted SSH token & `0600` config file.
		 */
		async function buildTargetForRunning(
			row: StoredMachineRow,
			cfg: StoredController,
			ctx: Context,
		): Promise<InstaboxTarget> {
			const piEnvBinary = piEnvDaemons().local ?? "pi-env";
			if (cfg.launcherCommand.length > 0) {
				const launcherCwd =
					row.workspaceDir ||
					(cfg.launcherWorkspaceRoot
						? join(cfg.launcherWorkspaceRoot, row.cloudMachineId)
						: DEFAULT_WORKSPACE_DIR);
				return {
					machine: row.thing,
					cloudMachineId: row.cloudMachineId,
					generation: row.generation,
					workspaceDir: launcherCwd,
					mode: "local-loopback",
					launcherCommand: [...cfg.launcherCommand],
					launcherCwd,
					piEnvBinary,
				};
			}

			// Fast path: reuse valid cached SSH config for the exact same (machine, generation).
			const now = Date.now();
			const existing = sshCache.get(row.thing);
			if (
				existing !== undefined &&
				existing.generation === row.generation &&
				existing.cloudMachineId === row.cloudMachineId &&
				now < existing.expiresAtMs - SSH_CACHE_EXPIRY_MARGIN_MS
			) {
				return {
					machine: row.thing,
					cloudMachineId: row.cloudMachineId,
					generation: row.generation,
					workspaceDir: row.workspaceDir || DEFAULT_WORKSPACE_DIR,
					mode: "ssh-launcher",
					sshConfigFile: existing.configFile,
					sshHostAlias: existing.alias,
					knownHostsFile: existing.knownHostsFile,
					hostKeyAlias: existing.hostKeyAlias,
					piEnvBinary,
				};
			}

			// Single-flight deduplication for concurrent token minting on the same machine!
			let inflight = sshInflight.get(row.thing);
			if (inflight === undefined) {
				inflight = (async (): Promise<CachedSshEntry> => {
					const prev = sshCache.get(row.thing);
					const { minted, connInfo } = await withClient(ctx, async (client) => {
						const tokenRes = await client.createSshToken(
							row.cloudMachineId,
							{ background: true, ttlSeconds: PASSIVE_SSH_TOKEN_TTL_SECONDS },
							ctx.abortSignal,
						);
						// Passive token safety: refuse if server reports `backgroundActive !== true`!
						if (tokenRes.backgroundActive !== true) {
							throw new ChordError({
								code: "unavailable",
								message: `fleet.instabox: passive SSH token refused because backgroundActive=${String(tokenRes.backgroundActive)}`,
								details: { message: messages.message("machinePaused") },
							});
						}
						const infoRes = await client
							.getConnectionInfo(row.cloudMachineId, ctx.abortSignal)
							.catch(() => undefined);
						return { minted: tokenRes, connInfo: infoRes };
					});

					const hostKeyAlias = `fleet-instabox-${row.cloudMachineId}`;
					const sshHost = minted.host || connInfo?.host || cfg.sshGatewayHost;
					const sshPort = minted.port || connInfo?.port || cfg.sshGatewayPort;

					// Populate strict known_hosts from `connection-info` `hostTrust` (never StrictHostKeyChecking=no!).
					const trust = await resolveHostTrustKnownHosts({
						runtimeDir: runtimeDir(),
						machine: row.thing,
						hostKeyAlias,
						host: sshHost,
						port: sshPort,
						...(connInfo?.hostTrust !== undefined ? { hostTrust: connInfo.hostTrust } : {}),
						...(cfg.sshKnownHostsFile ? { configuredKnownHostsFile: cfg.sshKnownHostsFile } : {}),
					});

					const written = await writeRestrictedSshConfig({
						runtimeDir: runtimeDir(),
						machine: row.thing,
						host: sshHost,
						port: sshPort,
						sshToken: minted.token,
						knownHostsFile: trust.knownHostsFile,
						hostKeyAlias: trust.hostKeyAlias,
					});

					const parsedExp = minted.expiresAt ? Date.parse(minted.expiresAt) : Number.NaN;
					const expiresAtMs = Number.isNaN(parsedExp)
						? Date.now() + PASSIVE_SSH_TOKEN_TTL_SECONDS * 1_000
						: parsedExp;

					const entry: CachedSshEntry = {
						generation: row.generation,
						cloudMachineId: row.cloudMachineId,
						configFile: written.configFile,
						alias: written.alias,
						knownHostsFile: trust.knownHostsFile,
						...(trust.tempKnownHostsFile !== undefined ? { tempKnownHostsFile: trust.tempKnownHostsFile } : {}),
						hostKeyAlias: trust.hostKeyAlias,
						expiresAtMs,
						tokenForScrub: minted.token,
					};

					sshCache.set(row.thing, entry);
					if (prev !== undefined) {
						void removeRestrictedSshConfig(prev.configFile);
						void removeRestrictedSshConfig(prev.tempKnownHostsFile);
					}
					return entry;
				})().finally(() => {
					sshInflight.delete(row.thing);
				});
				sshInflight.set(row.thing, inflight);
			}

			const resolved = await inflight;
			return {
				machine: row.thing,
				cloudMachineId: row.cloudMachineId,
				generation: row.generation,
				workspaceDir: row.workspaceDir || DEFAULT_WORKSPACE_DIR,
				mode: "ssh-launcher",
				sshConfigFile: resolved.configFile,
				sshHostAlias: resolved.alias,
				knownHostsFile: resolved.knownHostsFile,
				hostKeyAlias: resolved.hostKeyAlias,
				piEnvBinary,
			};
		}

		/** Starts or restarts the periodic lease renewal interval for one active lease. */
		function armLeaseRenewal(machine: InstaboxMachineId, cloudMachineId: string, lease: ActiveLease): void {
			if (lease.renewalTimer !== undefined) clearInterval(lease.renewalTimer);
			const intervalMs = leaseRenewalIntervalMs();
			const timer = setInterval(() => {
				const stillHeld = activeLeases.get(machine)?.get(lease.taskId);
				if (stillHeld !== lease) {
					clearInterval(timer);
					return;
				}
				// Use BACKGROUND_CONTEXT so Vault API-key lookups still succeed after the originating RPC ctx finishes.
				void withClient(BACKGROUND_CONTEXT, (client) =>
					client.putActivityLease(cloudMachineId, lease.taskId, DEFAULT_LEASE_TTL_SECONDS),
				).catch(() => {});
			}, intervalMs);
			timer.unref();
			lease.renewalTimer = timer;
		}

		return {
			problems,

			create: async ({ machine, input, idempotencyKey }, ctx) =>
				withMachineLock(machine, async () => {
					const cfg = store.controller.value;
					const autoSuspend = input.autoSuspendSeconds ?? cfg.defaultAutoSuspendSeconds;
					const workspaceDir = input.workspaceDir ?? DEFAULT_WORKSPACE_DIR;
					const boundSessionId = input.boundSessionId ?? "";
					const now = Date.now();

					if (input.mode === "attach") {
						const cloudId = input.machineId?.trim() ?? "";
						if (cloudId === "") {
							throw invalid("args", "fleet.instabox: attach mode requires machineId", {
								message: messages.message("invalidMachineId"),
							});
						}
						// Passive GET only — attaching a paused sandbox MUST NEVER wake it!
						const remote = await withClient(ctx, (client) => client.getMachine(cloudId, ctx.abortSignal));
						const row: StoredMachineRow = {
							thing: machine,
							cloudMachineId: remote.id || cloudId,
							machineName: input.machineName?.trim() || remote.name || cloudId,
							cloudState: remote.state,
							snapshotId: input.snapshotId ?? remote.snapshotId ?? "",
							template: input.template ?? remote.templateId ?? "",
							autoSuspendSeconds: remote.autoSuspendAfterSeconds ?? autoSuspend,
							workspaceDir,
							boundSessionId,
							activeLeaseCount: 0,
							settledAt: 0,
							deleteEligibleAt: 0,
							quarantineReason: "",
							cleanupStatus: "idle",
							verifiedGeneration: 0,
							generation: 1,
							orphaned: false,
							createdAt: now,
							updatedAt: now,
						};
						await store.insertMachine({ row }, ctx);
						await store.appendJournal(
							{
								thing: machine,
								cloudMachineId: row.cloudMachineId,
								event: "attached",
								detail: `state=${row.cloudState}`,
								generation: row.generation,
							},
							ctx,
						);
						return null;
					}

					// Provision mode: idempotent POST /v1/machines using real OpenAPI fields (`templateId`, `vcpus`, `memMiB`, `autoSuspendAfterSeconds`).
					const templateId = input.template ?? (input.snapshotId ? "" : cfg.defaultTemplate);
					const snapshotId = input.snapshotId ?? (input.template ? "" : cfg.defaultSnapshotId);
					const userMetadata: Record<string, string> = {};
					for (const entry of input.labels ?? []) {
						const eq = entry.indexOf("=");
						if (eq <= 0) continue;
						const k = entry.slice(0, eq).trim();
						const v = entry.slice(eq + 1).trim();
						if (!k || k === "piRoamMachineId" || k === "boundSessionId") continue;
						userMetadata[k] = v;
					}
					const key = idempotencyKey ?? `provision-${machine}`;
					const remote = await withClient(ctx, (client) =>
						client.createMachine(
							{
								githubSecret: cfg.githubSecret === true,
								...(input.machineName ? { name: input.machineName } : {}),
								...(templateId ? { templateId } : {}),
								...(snapshotId ? { snapshotId } : {}),
								...(input.vcpus !== undefined ? { vcpus: input.vcpus } : {}),
								...(input.memMiB !== undefined ? { memMiB: input.memMiB } : {}),
								autoSuspendAfterSeconds: autoSuspend,
								metadata: {
									...userMetadata,
									piRoamMachineId: machine,
									...(boundSessionId ? { boundSessionId } : {}),
								},
							},
							key,
							ctx.abortSignal,
						),
					);
					const row: StoredMachineRow = {
						thing: machine,
						cloudMachineId: remote.id,
						machineName: remote.name || input.machineName || remote.id,
						cloudState: remote.state,
						snapshotId: remote.snapshotId ?? snapshotId,
						template: remote.templateId ?? templateId,
						autoSuspendSeconds: remote.autoSuspendAfterSeconds ?? autoSuspend,
						workspaceDir,
						boundSessionId,
						activeLeaseCount: 0,
						settledAt: 0,
						deleteEligibleAt: 0,
						quarantineReason: "",
						cleanupStatus: "idle",
						verifiedGeneration: 0,
						generation: 1,
						orphaned: false,
						createdAt: now,
						updatedAt: now,
					};
					await store.insertMachine({ row }, ctx);
					const sizeNote =
						input.vcpus !== undefined || input.memMiB !== undefined
							? ` size=${input.vcpus ?? "?"}x${input.memMiB ?? "?"}`
							: "";
					await store.appendJournal(
						{
							thing: machine,
							cloudMachineId: row.cloudMachineId,
							event: "provisioned",
							detail: `state=${row.cloudState} templateId=${row.template} snapshot=${row.snapshotId}${sizeNote}`,
							generation: row.generation,
						},
						ctx,
					);
					return null;
				}),

			wake: async ({ machine, ifSleeping }, ctx) =>
				withMachineLock(machine, async () => {
					const row = await requireRow(machine, ctx);
					if (ifSleeping && row.cloudState === "running") return "running" as const;
					if (row.cloudState === "quarantined") {
						throw new ChordError({
							code: "unavailable",
							message: "fleet.instabox: quarantined machine cannot wake until reopened",
							details: { message: messages.message("machineQuarantined") },
						});
					}
					const nextGen = row.generation + 1;
					const idemKey = `wake-${row.cloudMachineId}-gen-${nextGen}-${uuidv7()}`;
					const remote = await wakeCloudMachine(row, idemKey, ctx);
					await clearCachedSsh(machine);
					// Any wake immediately invalidates prior cleanup verification (`unverified` + `verifiedGeneration: 0`)!
					const updated = await store.patchMachine(
						{
							thing: machine,
							patch: {
								cloudState: remote.state,
								cleanupStatus: "unverified",
								verifiedGeneration: 0,
								generation: nextGen,
							},
						},
						ctx,
					);
					await setProblem(machine, null, ctx);
					await store.appendJournal(
						{
							thing: machine,
							cloudMachineId: row.cloudMachineId,
							event: "woke_explicit",
							detail: `state=${updated.cloudState}`,
							generation: nextGen,
						},
						ctx,
					);
					return asCloudState(updated.cloudState);
				}),

			pause: async ({ machine }, ctx) =>
				withMachineLock(machine, async () => {
					const row = await requireRow(machine, ctx);
					const nextGen = row.generation + 1;
					// 1. Invalidate cached SSH configs & lease timers and persist bumped generation BEFORE calling /suspend
					//    so server & worker caches drop pre-pause targets immediately!
					await clearCachedSsh(machine);
					clearLeaseTimersForMachine(machine);
					await store.patchMachine(
						{
							thing: machine,
							patch: { cloudState: "suspended", activeLeaseCount: 0, generation: nextGen },
						},
						ctx,
					);
					await reconnectMachine(machine, ctx);

					// 2. Suspend the cloud VM with `Idempotency-Key` + operation polling; reconcile passively on failure.
					const idemKey = `suspend-${row.cloudMachineId}-gen-${nextGen}`;
					let finalState: string = "suspended";
					try {
						const remote = await withClient(ctx, (client) =>
							client.suspendMachine(row.cloudMachineId, idemKey, ctx.abortSignal),
						);
						finalState = remote.state;
					} catch (error) {
						try {
							const actual = await withClient(ctx, (client) =>
								client.getMachine(row.cloudMachineId, ctx.abortSignal),
							);
							await store.patchMachine({ thing: machine, patch: { cloudState: actual.state } }, ctx);
						} catch {
							// Keep suspended fallback if passive GET also fails.
						}
						throw error;
					}

					const updated = await store.patchMachine(
						{
							thing: machine,
							patch: { cloudState: finalState },
						},
						ctx,
					);
					await store.appendJournal(
						{
							thing: machine,
							cloudMachineId: row.cloudMachineId,
							event: "paused",
							detail: `state=${updated.cloudState}`,
							generation: nextGen,
						},
						ctx,
					);
					return asCloudState(updated.cloudState);
				}),

			refresh: async ({ machine }, ctx) =>
				withMachineLock(machine, async () => {
					const row = await requireRow(machine, ctx);
					// Passive GET only — NEVER wakes!
					const remote = await withClient(ctx, (client) => client.getMachine(row.cloudMachineId, ctx.abortSignal));
					const nextState = row.cloudState === "quarantined" ? "quarantined" : remote.state;
					const updated = await store.patchMachine(
						{
							thing: machine,
							patch: { cloudState: nextState, machineName: remote.name || row.machineName },
						},
						ctx,
					);
					if (nextState !== "running") {
						await clearCachedSsh(machine);
						await reconnectMachine(machine, ctx);
					}
					return asCloudState(updated.cloudState);
				}),

			bindSession: async ({ machine, sessionId }, ctx) =>
				withMachineLock(machine, async () => {
					const row = await requireRow(machine, ctx);
					const nextGen = row.generation + 1;
					await clearCachedSsh(machine);
					const updated = await store.patchMachine(
						{
							thing: machine,
							patch: { boundSessionId: sessionId.trim(), generation: nextGen },
						},
						ctx,
					);
					await store.appendJournal(
						{
							thing: machine,
							cloudMachineId: row.cloudMachineId,
							event: "session_bound",
							detail: `session=${updated.boundSessionId || "none"}`,
							generation: updated.generation,
						},
						ctx,
					);
					return updated.boundSessionId;
				}),

			settle: async ({ machine, gracePeriodMs }, ctx) =>
				withMachineLock(machine, async () => {
					const row = await requireRow(machine, ctx);
					const cfg = store.controller.value;
					const now = Date.now();
					const grace = gracePeriodMs ?? cfg.deleteGracePeriodMs;
					const deleteEligibleAt = now + grace;
					await store.patchMachine(
						{
							thing: machine,
							patch: {
								settledAt: now,
								deleteEligibleAt,
								cleanupStatus: row.cloudState === "quarantined" ? "quarantined" : "settled",
								verifiedGeneration: 0,
							},
						},
						ctx,
					);
					await store.appendJournal(
						{
							thing: machine,
							cloudMachineId: row.cloudMachineId,
							event: "settled",
							detail: `eligibleAt=${deleteEligibleAt} graceMs=${grace}`,
							generation: row.generation,
						},
						ctx,
					);
					return { settledAt: now, deleteEligibleAt };
				}),

			reopen: async ({ machine }, ctx) =>
				withMachineLock(machine, async () => {
					const row = await requireRow(machine, ctx);
					let nextState = asCloudState(row.cloudState);
					if (nextState === "quarantined") {
						// Passive GET to restore true cloud state without waking!
						try {
							const remote = await withClient(ctx, (client) =>
								client.getMachine(row.cloudMachineId, ctx.abortSignal),
							);
							nextState = remote.state;
						} catch {
							nextState = "suspended";
						}
					}
					const nextGen = row.generation + 1;
					await clearCachedSsh(machine);
					const updated = await store.patchMachine(
						{
							thing: machine,
							patch: {
								cloudState: nextState,
								settledAt: 0,
								deleteEligibleAt: 0,
								quarantineReason: "",
								cleanupStatus: "idle",
								verifiedGeneration: 0,
								generation: nextGen,
							},
						},
						ctx,
					);
					await store.appendJournal(
						{
							thing: machine,
							cloudMachineId: row.cloudMachineId,
							event: "reopened",
							detail: `state=${updated.cloudState}`,
							generation: nextGen,
						},
						ctx,
					);
					return asCloudState(updated.cloudState);
				}),

			verifyCleanup: async ({ machine }, ctx) =>
				withMachineLock(machine, async () => {
					const row = await requireRow(machine, ctx);
					const verifyGen = row.generation;
					const leases = activeLeases.get(machine)?.size ?? row.activeLeaseCount;
					let conn: Connection | undefined;
					let env: RemoteExecutionEnv | undefined;
					let unreachableReason: string | undefined;

					if (row.cloudState !== "running") {
						unreachableReason = `cloud_state_${row.cloudState}`;
					} else {
						try {
							const target = await buildTargetForRunning(row, store.controller.value, ctx);
							conn = openInstaboxConnection(target, Connection, undefined, { sshConnection, piEnvDaemons });
							await conn.info(ctx.abortSignal);
							env = new RemoteExecutionEnv({
								connection: conn,
								id: filesOf(machine),
								cwd: target.workspaceDir,
							});
						} catch (error) {
							const rawErr = error instanceof Error ? error.message : String(error);
							unreachableReason = scrubSecrets(rawErr, activeScrubTokens(machine));
						}
					}

					let result: CleanupCheckResult;
					try {
						result = await verifyWorkspaceClean({
							activeLeaseCount: leases,
							workspaceDir: row.workspaceDir || DEFAULT_WORKSPACE_DIR,
							env,
							...(unreachableReason !== undefined ? { unreachableReason } : {}),
							context: ctx,
						});
					} finally {
						await conn?.close().catch(() => {});
					}

					const scrubbedReasons = result.reasons.map((r) => scrubSecrets(r, activeScrubTokens(machine)));
					const cleanResult: CleanupCheckResult = {
						...result,
						reasons: scrubbedReasons,
					};

					if (cleanResult.clean) {
						await store.patchMachine(
							{
								thing: machine,
								patch: {
									cleanupStatus: "clean",
									verifiedGeneration: verifyGen,
									quarantineReason: "",
								},
							},
							ctx,
						);
						await store.appendJournal(
							{
								thing: machine,
								cloudMachineId: row.cloudMachineId,
								event: "cleanup_verified_clean",
								detail: `clean gen=${verifyGen}`,
								generation: verifyGen,
							},
							ctx,
						);
					} else {
						const reasonText = scrubbedReasons.join("; ");
						const nextGen = row.generation + 1;
						await clearCachedSsh(machine);
						await reconnectMachine(machine, ctx);
						await store.patchMachine(
							{
								thing: machine,
								patch: {
									cloudState: "quarantined",
									cleanupStatus: "quarantined",
									verifiedGeneration: 0,
									quarantineReason: reasonText,
									generation: nextGen,
								},
							},
							ctx,
						);
						await store.appendJournal(
							{
								thing: machine,
								cloudMachineId: row.cloudMachineId,
								event: "cleanup_quarantined",
								detail: reasonText,
								generation: nextGen,
							},
							ctx,
						);
					}
					return cleanResult;
				}),

			requestDelete: async ({ machine, confirmMachineId }, ctx): Promise<DeleteResult> =>
				withMachineLock(machine, async () => {
					const row = await requireRow(machine, ctx);
					const cfg = store.controller.value;
					const leases = activeLeases.get(machine)?.size ?? row.activeLeaseCount;

					if (confirmMachineId !== undefined && confirmMachineId !== row.cloudMachineId) {
						throw invalid("args", "fleet.instabox: confirmMachineId mismatch", {
							message: messages.message("deleteConfirmMismatch"),
						});
					}
					if (row.settledAt <= 0 || row.deleteEligibleAt <= 0) {
						await store.appendJournal(
							{
								thing: machine,
								cloudMachineId: row.cloudMachineId,
								event: "delete_blocked",
								detail: "not_settled",
								generation: row.generation,
							},
							ctx,
						);
						return { deleted: false, auditOnly: !cfg.deletionArmed, reason: "not_settled" };
					}
					if (Date.now() < row.deleteEligibleAt) {
						await store.appendJournal(
							{
								thing: machine,
								cloudMachineId: row.cloudMachineId,
								event: "delete_blocked",
								detail: `grace_pending_until_${row.deleteEligibleAt}`,
								generation: row.generation,
							},
							ctx,
						);
						return { deleted: false, auditOnly: !cfg.deletionArmed, reason: "grace_period_pending" };
					}
					if (leases > 0) {
						await store.appendJournal(
							{
								thing: machine,
								cloudMachineId: row.cloudMachineId,
								event: "delete_blocked",
								detail: `active_leases_${leases}`,
								generation: row.generation,
							},
							ctx,
						);
						return { deleted: false, auditOnly: !cfg.deletionArmed, reason: "active_leases" };
					}
					// Strictly verify cleanup is STILL valid for the current generation (fail closed on stale verification!).
					if (
						row.cloudState === "quarantined" ||
						row.cleanupStatus !== "clean" ||
						row.verifiedGeneration <= 0 ||
						row.verifiedGeneration !== row.generation
					) {
						await store.appendJournal(
							{
								thing: machine,
								cloudMachineId: row.cloudMachineId,
								event: "delete_blocked",
								detail: `cleanup_${row.cleanupStatus}_verifiedGen_${row.verifiedGeneration}_gen_${row.generation}_state_${row.cloudState}`,
								generation: row.generation,
							},
							ctx,
						);
						return { deleted: false, auditOnly: !cfg.deletionArmed, reason: "cleanup_not_verified" };
					}

					// Audit-only mode by default: NEVER calls DELETE until deletionArmed === true!
					if (!cfg.deletionArmed) {
						await store.appendJournal(
							{
								thing: machine,
								cloudMachineId: row.cloudMachineId,
								event: "delete_audit_dry_run",
								detail: "eligible_and_clean_but_deletion_disarmed",
								generation: row.generation,
							},
							ctx,
						);
						return { deleted: false, auditOnly: true, reason: "audit_only_mode" };
					}

					// Fence writes & drop connections BEFORE sending cloud DELETE so no concurrent tool can dirty the tree!
					const fenceGen = row.generation + 1;
					await clearCachedSsh(machine);
					clearLeaseTimersForMachine(machine);
					await store.patchMachine(
						{
							thing: machine,
							patch: {
								boundSessionId: "",
								activeLeaseCount: 0,
								cleanupStatus: "unverified",
								verifiedGeneration: 0,
								generation: fenceGen,
							},
						},
						ctx,
					);
					await reconnectMachine(machine, ctx);

					// Send DELETE with X-Confirm-Delete + Idempotency-Key and poll HTTP 202 operation until `succeeded`!
					const idempotencyKey = `delete-${row.cloudMachineId}-gen-${fenceGen}`;
					const deleted = await withClient(ctx, (client) =>
						client.deleteMachine(row.cloudMachineId, idempotencyKey, ctx.abortSignal),
					);
					if (!deleted.deleted) {
						throw new Error(`fleet.instabox: delete operation for ${row.cloudMachineId} did not succeed`);
					}

					await store.patchMachine(
						{
							thing: machine,
							patch: {
								cloudState: "stopped",
								cleanupStatus: "deleted",
								verifiedGeneration: 0,
								orphaned: true,
							},
						},
						ctx,
					);
					await store.appendJournal(
						{
							thing: machine,
							cloudMachineId: row.cloudMachineId,
							event: "cloud_deleted",
							detail: `confirmed=${row.cloudMachineId}${deleted.operationId ? ` op=${deleted.operationId}` : ""}`,
							generation: fenceGen,
						},
						ctx,
					);
					return { deleted: true, auditOnly: false, reason: "deleted" };
				}),

			preparePassive: async ({ machine, sessionId }, ctx) => {
				// STRICTLY PASSIVE: check durable state first; NEVER wake a sleeping/paused/quarantined box!
				const row = await requireRow(machine, ctx);
				if (
					sessionId !== undefined &&
					row.boundSessionId !== "" &&
					row.boundSessionId !== SHARED_MULTI_SESSION &&
					row.boundSessionId !== sessionId
				) {
					throw forbidden(`fleet.instabox: machine ${machine} is bound to session ${row.boundSessionId}`, {
						message: messages.message("crossSessionDenied"),
					});
				}
				if (row.cloudState === "quarantined") {
					throw new ChordError({
						code: "unavailable",
						message: `fleet.instabox: machine ${machine} is quarantined`,
						details: { message: messages.message("machineQuarantined") },
					});
				}
				if (row.cloudState !== "running") {
					throw new ChordError({
						code: "unavailable",
						message: `fleet.instabox: machine ${machine} is ${row.cloudState} (passive read will not wake)`,
						details: { message: messages.message("machinePaused") },
					});
				}
				return buildTargetForRunning(row, store.controller.value, ctx);
			},

			acquireWorkLease: async ({ machine, sessionId, taskId, toolName }, ctx) =>
				withMachineLock(machine, async () => {
					const row = await requireRow(machine, ctx);
					const cfg = store.controller.value;

					// Enforce allowlisted VM-bound tool (or turn-start user message wake) server-side too (defense in depth).
					const allowed = new Set(cfg.vmBoundTools);
					if (toolName !== TURN_WAKE_TOOL && !allowed.has(toolName)) {
						throw forbidden(`fleet.instabox: tool "${toolName}" is not allowlisted for VM wake`);
					}

					// Enforce one-session-per-box ownership binding (unless box is explicitly in shared `*` multi-thread mode).
					if (
						row.boundSessionId !== "" &&
						row.boundSessionId !== SHARED_MULTI_SESSION &&
						row.boundSessionId !== sessionId
					) {
						throw forbidden(`fleet.instabox: machine ${machine} is bound to session ${row.boundSessionId}`, {
							message: messages.message("crossSessionDenied"),
						});
					}
					if (row.cloudState === "quarantined") {
						throw new ChordError({
							code: "unavailable",
							message: `fleet.instabox: machine ${machine} is quarantined`,
							details: { message: messages.message("machineQuarantined") },
						});
					}

					let current = row;
					// Immediately invalidate any prior cleanup verification once authorized work is requested!
					const needsInvalidation =
						current.cleanupStatus === "clean" ||
						current.verifiedGeneration !== 0 ||
						current.boundSessionId === "";
					if (needsInvalidation) {
						const bumpedGen =
							current.cleanupStatus === "clean" || current.verifiedGeneration !== 0
								? current.generation + 1
								: current.generation;
						current = await store.patchMachine(
							{
								thing: machine,
								patch: {
									...(current.boundSessionId === "" ? { boundSessionId: sessionId } : {}),
									cleanupStatus: "unverified",
									verifiedGeneration: 0,
									generation: bumpedGen,
								},
							},
							ctx,
						);
					}

					// If cached state claims "running" with no active leases, verify live cloud state first so an
					// auto-suspended VM is detected and woken cleanly instead of wedging on stale cached state.
					const existingLeases = activeLeases.get(machine);
					if (
						current.cloudState === "running" &&
						cfg.launcherCommand.length === 0 &&
						(existingLeases === undefined || existingLeases.size === 0)
					) {
						const live = await withClient(ctx, (client) =>
							client.getMachine(current.cloudMachineId, ctx.abortSignal),
						).catch(() => undefined);
						if (live && live.state !== current.cloudState) {
							current = await store.patchMachine({ thing: machine, patch: { cloudState: live.state } }, ctx);
						}
					}

					// Single-flight wake: call `/start` for stopped or `/resume` for suspended (only if not already running!).
					if (current.cloudState !== "running") {
						const nextGen = current.generation + 1;
						const idemKey = `tool-wake-${current.cloudMachineId}-gen-${nextGen}-${taskId}`;
						const remote = await wakeCloudMachine(current, idemKey, ctx);
						await clearCachedSsh(machine);
						current = await store.patchMachine(
							{
								thing: machine,
								patch: {
									cloudState: remote.state,
									cleanupStatus: "unverified",
									verifiedGeneration: 0,
									generation: nextGen,
								},
							},
							ctx,
						);
						await setProblem(machine, null, ctx);
						await reconnectMachine(machine, ctx);
						await store.appendJournal(
							{
								thing: machine,
								cloudMachineId: current.cloudMachineId,
								event: "woke_for_tool",
								detail: `tool=${toolName} task=${taskId} session=${sessionId}`,
								generation: nextGen,
							},
							ctx,
						);
					}

					// Acquire or refresh idempotent activity lease on InstaBox API.
					await withClient(ctx, (client) =>
						client.putActivityLease(current.cloudMachineId, taskId, DEFAULT_LEASE_TTL_SECONDS, ctx.abortSignal),
					);

					// Deduplicate retries by taskId and arm periodic renewal (~120s for 300s TTL).
					let leases = activeLeases.get(machine);
					if (leases === undefined) {
						leases = new Map();
						activeLeases.set(machine, leases);
					}
					const prevLease = leases.get(taskId);
					if (prevLease?.renewalTimer !== undefined) clearInterval(prevLease.renewalTimer);
					const nextLease: ActiveLease = { taskId, sessionId, toolName, acquiredAt: Date.now() };
					leases.set(taskId, nextLease);
					armLeaseRenewal(machine, current.cloudMachineId, nextLease);

					current = await store.patchMachine(
						{
							thing: machine,
							patch: { activeLeaseCount: leases.size },
						},
						ctx,
					);

					return {
						leaseId: taskId,
						generation: current.generation,
						cloudState: asCloudState(current.cloudState),
					};
				}),

			releaseWorkLease: async ({ machine, taskId }, ctx) =>
				withMachineLock(machine, async () => {
					const row = await store.getMachine({ thing: machine }, ctx);
					const leases = activeLeases.get(machine);
					const existing = leases?.get(taskId);
					if (existing?.renewalTimer !== undefined) clearInterval(existing.renewalTimer);
					leases?.delete(taskId);
					const remaining = leases?.size ?? 0;
					if (leases !== undefined && remaining === 0) activeLeases.delete(machine);

					if (row !== null) {
						try {
							await withClient(ctx, (client) =>
								client.deleteActivityLease(row.cloudMachineId, taskId, ctx.abortSignal),
							);
						} catch {
							// Best-effort cloud delete; local count still reconciles cleanly.
						}
						await store.patchMachine(
							{
								thing: machine,
								patch: { activeLeaseCount: remaining },
							},
							ctx,
						);
					}
					return null;
				}),

			reportProblem: async ({ machine, problem }, ctx) => {
				if (problem === null) {
					await setProblem(machine, null, ctx);
					return null;
				}
				const scrubbed = {
					...problem,
					details:
						typeof problem.details === "string" ? scrubSecrets(problem.details, activeScrubTokens(machine)) : "",
				} as Problem;
				await setProblem(machine, scrubbed, ctx);
				return null;
			},

			handleDeleted: async ({ machine }, ctx) =>
				withMachineLock(machine, async () => {
					await clearCachedSsh(machine);
					clearLeaseTimersForMachine(machine);
					const orphaned = await store.markOrphaned({ thing: machine }, ctx);
					if (orphaned !== null) {
						// NEVER cascade directly to DELETE /v1/machines/{id}!
						await store.appendJournal(
							{
								thing: machine,
								cloudMachineId: orphaned.cloudMachineId,
								event: "roam_thing_deleted_orphaned",
								detail: "retained_in_journal_no_cloud_delete",
								generation: orphaned.generation,
							},
							ctx,
						);
					}
					return null;
				}),

			configure: async ({ patch }, ctx) => {
				const updated = await store.patchController({ patch }, ctx);
				return controllerViewOf(updated);
			},

			setApiKey: async ({ apiKey }, ctx) => {
				const trimmed = apiKey.trim();
				if (trimmed.length === 0) throw invalid("args", "fleet.instabox: apiKey cannot be empty");
				const thing = await anchorThingId(ctx);
				const prevToken = store.controller.value.apiKeyToken;
				const bytes = new TextEncoder().encode(trimmed);
				let newToken: string;
				try {
					newToken = await putVaultSecret(secrets, thing, bytes, ctx);
				} finally {
					bytes.fill(0);
				}
				await store.patchController({ patch: {}, apiKeyToken: newToken }, ctx);
				if (prevToken !== "" && prevToken !== newToken) {
					await secrets.remove({ thing: thing as never, token: prevToken }, ctx).catch(() => {});
				}
				return true;
			},

			clearApiKey: async (ctx) => {
				const prevToken = store.controller.value.apiKeyToken;
				if (prevToken !== "") {
					const thing = await anchorThingId(ctx);
					await store.patchController({ patch: {}, apiKeyToken: "" }, ctx);
					await secrets.remove({ thing: thing as never, token: prevToken }, ctx).catch(() => {});
				}
				return true;
			},

			checkCliAuth: async (ctx) => {
				const status = await probeCliAuth();
				await store.patchController(
					{
						patch: {},
						cliAuthenticated: status.authenticated,
						cliUser: status.user,
					},
					ctx,
				);
				return status;
			},

			journalForMachine: ({ cloudMachineId }, ctx) => store.journalByCloudMachine({ cloudMachineId }, ctx),
		};
	});
}

/** Converts an unknown error to a Pi Roam `Problem` (sanitized: never leaks API keys, Bearer tokens, or SSH tokens). */
export function problemOf(error: unknown, extraTokens: readonly string[] = []): Problem {
	const raw =
		error instanceof InstaboxApiError
			? `${error.code}: ${error.message}`
			: error instanceof Error
				? error.message
				: String(error);
	const sanitized = scrubSecrets(raw, extraTokens);
	return {
		message: messages.message("machinePaused"),
		details: sanitized.slice(0, 500),
	};
}
