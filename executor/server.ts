// Server facet for `executor`:
// - Persists non-secret Executor CLI configuration (`host`, `binaryPath`, `profile`, `injectPrompt`).
// - Provides owner-only headless `executor login` flow keeping verification URLs/codes strictly in ephemeral RAM.
// - Proxies allowlisted `executor` CLI subcommands (`search`, `describe`, `call`, `execute`, `skills`, `resume`,
//   `whoami`) for the owner and the owner's exclusive single-person session workers — so native Pi threads AND
//   remote InstaBox VM threads share the host's single authenticated Executor sign-in with zero credentials on VMs.

import { type ChildProcessWithoutNullStreams, execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
	type Admission,
	type Admit,
	allow,
	bool,
	type Ctx,
	callerKeyOf,
	constant,
	defineFacet,
	deny,
	forbidden,
	invalid,
	method,
	NO_THING,
	obj,
	type PiRoamPrincipal,
	type SessionId,
	ShareList,
	str,
} from "@earendil-works/pi-roam/v1";
import { callerKey, OwnerAccess, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	APP_INSPECTION_SKILLS_TIMEOUT_MS,
	APP_INVENTORY_TTL_MS,
	APPS_CACHE_ENTRIES_MAX,
	type AppRun,
	type AppsCacheEntry,
	appsCacheKey,
	cachedAppsFor,
	discoverApps,
	inspectApp,
	pruneAppsCache,
	safeSlug,
} from "./apps.ts";
import {
	DEFAULT_EXECUTOR_HOST,
	type ExecutorApp,
	type ExecutorAppInspection,
	ExecutorApps,
	type ExecutorAppsRefresh,
	ExecutorBridge,
	type ExecutorCliResult,
	ExecutorConfig,
	ExecutorInlineApps,
	ExecutorInlineRefresh,
	type ExecutorLoginState,
	type ExecutorStatus,
} from "./contract.ts";
import { executorPlugin } from "./plugin.ts";

const execFileAsync = promisify(execFile);

const ALLOWED_SUBCOMMANDS = new Set(["search", "describe", "call", "execute", "skills", "resume", "whoami"]);
const DISALLOWED_FLAGS = new Set(["--host", "--profile", "--server", "--standalone"]);
const CLI_TIMEOUT_MS = 120_000;
const STATUS_TIMEOUT_MS = 15_000;
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
const DEFAULT_ROW_ID = "default";

const DEFAULT_CONFIG: ExecutorConfig = {
	host: DEFAULT_EXECUTOR_HOST,
	binaryPath: "",
	profile: "",
	injectPrompt: true,
};

const ConfigTable = executorPlugin.table("config", {
	version: 1,
	columns: {
		id: str(),
		host: str(),
		binaryPath: str(),
		profile: str(),
		injectPrompt: bool(),
	},
	key: ["id"],
});

const ExecutorStore = executorPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		config: ExecutorConfig,
		save: method(ExecutorConfig, ExecutorConfig),
		verifyExclusiveOwner: method(obj({ session: str() }), bool()),
	},
});

// Server-side app inventory cache lives only in process RAM per host instance, isolated by owner + host + profile,
// with a TTL. Raw CLI responses are never stored; only sanitized metadata from apps.ts is retained.

function resolveExecutorBinary(override: string): string {
	const trimmed = override.trim();
	if (trimmed !== "") return trimmed;
	const localBin = path.join(homedir(), ".local", "bin", "executor");
	if (existsSync(localBin)) return localBin;
	return "executor";
}

function buildExecutorEnv(): NodeJS.ProcessEnv {
	const localBin = path.join(homedir(), ".local", "bin");
	const curPath = process.env.PATH || "/usr/local/bin:/usr/bin:/bin";
	const nextPath = curPath.split(path.delimiter).includes(localBin)
		? curPath
		: `${localBin}${path.delimiter}${curPath}`;
	return {
		...process.env,
		PATH: nextPath,
		EXECUTOR_KEY_STORAGE: "file",
		EXECUTOR_NO_UPDATE_CHECK: "1",
	};
}

const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[a-zA-Z]`, "g");

/** Parses verification URL and device code from `executor login` stdout/stderr chunks. */
export function parseExecutorLoginOutput(chunk: string): { url?: string; code?: string } {
	const clean = chunk.replace(ANSI_ESCAPE_RE, "");
	const urlMatch = clean.match(/https?:\/\/[^\s"'<>]+/);
	const codeMatch =
		clean.match(/(?:code|enter)[:\s]+([A-Z0-9]{4,8}-[A-Z0-9]{4,8})/i) ?? clean.match(/\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/);
	return {
		...(urlMatch ? { url: urlMatch[0].replace(/[.,;)]+$/, "") } : {}),
		...(codeMatch ? { code: codeMatch[1] } : {}),
	};
}

async function runCliProcess(
	binary: string,
	args: readonly string[],
	stdin: string | undefined,
	timeoutMs: number,
): Promise<ExecutorCliResult> {
	if (stdin === undefined) {
		try {
			const res = await execFileAsync(binary, [...args], {
				env: buildExecutorEnv(),
				timeout: timeoutMs,
				maxBuffer: MAX_OUTPUT_BYTES,
			});
			return { exitCode: 0, stdout: res.stdout, stderr: res.stderr };
		} catch (err) {
			const e = err as NodeJS.ErrnoException & { stdout?: string; stderr?: string; code?: number | string };
			const exitCode = typeof e.code === "number" ? e.code : 1;
			return {
				exitCode,
				stdout: typeof e.stdout === "string" ? e.stdout : "",
				stderr: typeof e.stderr === "string" && e.stderr !== "" ? e.stderr : e.message,
			};
		}
	}

	return await new Promise<ExecutorCliResult>((resolve) => {
		const child = spawn(binary, [...args], {
			env: buildExecutorEnv(),
			stdio: ["pipe", "pipe", "pipe"],
		});
		let stdout = "";
		let stderr = "";
		let settled = false;
		const finish = (exitCode: number) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve({ exitCode, stdout, stderr });
		};
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
			stderr += `\nExecutor CLI timed out after ${Math.round(timeoutMs / 1000)}s.`;
			finish(124);
		}, timeoutMs);
		timer.unref();
		child.stdout.on("data", (d: Buffer) => {
			if (stdout.length < MAX_OUTPUT_BYTES) stdout += d.toString("utf8");
		});
		child.stderr.on("data", (d: Buffer) => {
			if (stderr.length < MAX_OUTPUT_BYTES) stderr += d.toString("utf8");
		});
		child.on("error", (err) => {
			stderr += err.message;
			finish(1);
		});
		child.on("close", (code) => {
			finish(code ?? 1);
		});
		child.stdin.on("error", () => {});
		child.stdin.end(stdin, "utf8");
	});
}

async function requireExclusiveOwnerAgent(session: string, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const sid = session as SessionId;
	const kindRef = await ctx.get(WorkspaceKindOf, { workspace: sid });
	try {
		if (kindRef.kind.value !== SessionWorkspace.name) {
			throw forbidden("executor: only the Pi owner's exclusive sessions may invoke Executor");
		}
	} finally {
		kindRef.release();
	}
	const shares = await ctx.get(ShareList, { workspace: sid, thing: NO_THING });
	try {
		const watch = await shares.list.watch(ctx);
		try {
			const others = watch.value.rows.filter(({ party }) => party.kind !== "agent" || party.session !== sid);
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
				try {
					if (access.owner.value) return;
				} finally {
					access.release();
				}
			}
		} finally {
			await watch.stop();
		}
	} finally {
		shares.release();
	}
	throw forbidden("executor: shared or non-owner sessions cannot access the owner's Executor credentials");
}

type BridgeAdmission = { readonly isOwner: boolean; readonly isWorker: boolean; readonly session?: string };

const bridgeAccess: Admit<typeof ExecutorBridge, PiRoamPrincipal> = (_params, principal, self) => {
	if (principal.kind === "server") {
		return constant(allow({ isOwner: true, isWorker: false }));
	}
	if (principal.kind === "worker") {
		return constant(allow({ isOwner: false, isWorker: true, session: principal.session }));
	}
	if (principal.kind === "person") {
		const access = self.get(OwnerAccess, { callerKey: callerKey(principal) });
		return self.derive(
			[access.owner],
			([isOwner]): Admission<BridgeAdmission> => allow({ isOwner: isOwner === true, isWorker: false }),
		);
	}
	return constant(deny("executor: unauthorized caller"));
};

export default defineFacet((host, self) => {
	self.contribute(Preferences, [ExecutorInlineApps, ExecutorInlineRefresh]);
	// This host instance's app inventory cache (in-memory only; TTL and key isolation via apps.ts helpers).
	const appsCache = new Map<string, AppsCacheEntry>();
	const cachedAppsSnapshot = (key: string) => {
		const now = Date.now();
		const entries = pruneAppsCache([...appsCache.values()], now, APPS_CACHE_ENTRIES_MAX);
		appsCache.clear();
		for (const entry of entries) appsCache.set(entry.key, entry);
		return cachedAppsFor(entries, key, now);
	};
	const storeAppsSnapshot = (entry: AppsCacheEntry): void => {
		const now = Date.now();
		const entries = pruneAppsCache(
			[...appsCache.values()].filter((kept) => kept.key !== entry.key),
			now,
			APPS_CACHE_ENTRIES_MAX - 1,
		);
		appsCache.clear();
		appsCache.set(entry.key, entry);
		for (const kept of entries) appsCache.set(kept.key, kept);
	};

	host.serve(ExecutorStore, (_params, self) => {
		const table = self.table(ConfigTable);
		const config = self.writable<ExecutorConfig>(DEFAULT_CONFIG);

		self.open(
			async (ctx) => {
				const row = await self.tx((tx) => tx.get(table, { id: DEFAULT_ROW_ID }), ctx);
				if (row !== undefined) {
					config.set({
						host: row.host,
						binaryPath: row.binaryPath,
						profile: row.profile,
						injectPrompt: row.injectPrompt,
					});
				}
			},
			() => {},
		);

		return {
			config: self.derive([config], ([now]) => now),
			save: async (next, ctx) => {
				await self.tx((tx) => tx.put(table, { id: DEFAULT_ROW_ID, ...next }), ctx);
				config.set(next);
				return next;
			},
			verifyExclusiveOwner: async ({ session }, ctx) => {
				await requireExclusiveOwnerAgent(session, ctx);
				return true;
			},
		};
	});

	let activeLogin: {
		child: ChildProcessWithoutNullStreams;
		state: ExecutorLoginState;
	} | null = null;

	const idleLoginState = (): ExecutorLoginState => ({
		active: false,
		status: "idle",
		verificationUrl: "",
		userCode: "",
		detail: "",
		updatedAt: Date.now(),
	});

	const stopActiveLogin = (): ExecutorLoginState => {
		if (activeLogin) {
			try {
				activeLogin.child.kill("SIGTERM");
			} catch {
				// Ignore already-exited child.
			}
			activeLogin = null;
		}
		return idleLoginState();
	};

	// Resolves the configured CLI for fixed read-only discovery/app calls; flags stay server-controlled.
	const appRunner = (cfg: ExecutorConfig, options: { readonly timeoutMs?: number } = {}): AppRun => {
		return async ({ subcommand, args, stdin }) => {
			if (subcommand !== "call" && subcommand !== "search" && subcommand !== "skills") {
				throw new Error("Disallowed discovery subcommand");
			}
			const binary = resolveExecutorBinary(cfg.binaryPath);
			const fullArgs = [subcommand, "--host", cfg.host || DEFAULT_EXECUTOR_HOST];
			if (cfg.profile.trim() !== "") fullArgs.push("--profile", cfg.profile.trim());
			fullArgs.push(...args);
			return await runCliProcess(binary, fullArgs, stdin, options.timeoutMs ?? CLI_TIMEOUT_MS);
		};
	};

	// Concurrency guards prevent duplicate in-flight CLI work (deliberate Refresh, on-demand Inspect).
	// Each key has an epoch and data version: clear/profile switches bump the epoch (invalidating pending CLI work);
	// cache mutations bump the data version (invalidating pending inspections even for the same slug).
	type Flight<T> = { readonly promise: Promise<T>; readonly epoch: number };
	type CacheSignal = { epoch: number; dataVersion: number; manualOnly?: boolean };
	const refreshInFlight = new Map<string, Flight<ExecutorAppsRefresh>>();
	const inspectInFlight = new Map<string, Flight<ExecutorAppInspection>>();
	const refreshSignals = new Map<string, CacheSignal>();
	const inspectSignals = new Map<string, CacheSignal>();
	const signalOf = (signals: Map<string, CacheSignal>, flightKey: string): CacheSignal => {
		let signal = signals.get(flightKey);
		if (!signal) {
			signal = { epoch: 0, dataVersion: 0 };
			signals.set(flightKey, signal);
		}
		return signal;
	};
	const bumpEpoch = (flightKey: string): void => {
		const signal = signalOf(refreshSignals, flightKey);
		signal.epoch += 1;
		signal.dataVersion += 1;
		refreshInFlight.delete(flightKey);
	};
	const bumpInspectEpoch = (prefix: string): void => {
		for (const [flightKey, signal] of inspectSignals) {
			if (!flightKey.startsWith(prefix)) continue;
			signal.epoch += 1;
			signal.dataVersion += 1;
			inspectInFlight.delete(flightKey);
		}
	};
	const bumpDataVersion = (flightKey: string): void => {
		signalOf(refreshSignals, flightKey).dataVersion += 1;
		signalOf(inspectSignals, flightKey).dataVersion += 1;
	};

	// Serves the owner-only app inventory cache. State is derived from the configured host/profile and current
	// owner principal; TTL expiry is enforced on every read via apps.ts helpers.
	host.serve(
		ExecutorApps,
		(_params, principal, admitted, self) => {
			const store = self.get(ExecutorStore, {});
			const config = store.config;
			const ownerKey = principal.kind === "person" ? `person:${principal.person}` : principal.kind;
			const key = (): string => {
				const cfg = config.value;
				return appsCacheKey(ownerKey, cfg.host || DEFAULT_EXECUTOR_HOST, cfg.profile);
			};
			const ensureOwner = () => {
				if (!admitted.isOwner) throw forbidden("executor: only the Pi owner may discover Executor apps");
			};
			const cached = (): { apps: readonly ExecutorApp[]; loadedAt: number; expiresAt: number } => {
				const snapshot = cachedAppsSnapshot(key());
				return { apps: [...snapshot.apps], loadedAt: snapshot.loadedAt, expiresAt: snapshot.expiresAt };
			};
			const appsState = self.writable<{ apps: ExecutorApp[]; loadedAt: number; expiresAt: number }>({
				apps: [],
				loadedAt: 0,
				expiresAt: 0,
			});
			let expiryTimer: ReturnType<typeof setTimeout> | undefined;
			const clearExpiryTimer = () => {
				if (expiryTimer !== undefined) {
					clearTimeout(expiryTimer);
					expiryTimer = undefined;
				}
			};
			// Keep state synced with cache changes (including expiry observed on read and profile switches).
			const sync = () => {
				const snapshot = cached();
				appsState.set({ apps: [...snapshot.apps], loadedAt: snapshot.loadedAt, expiresAt: snapshot.expiresAt });
				clearExpiryTimer();
				const remaining = snapshot.expiresAt - Date.now();
				if (snapshot.apps.length > 0 && remaining > 0) {
					expiryTimer = setTimeout(() => {
						expiryTimer = undefined;
						sync();
					}, remaining);
					expiryTimer.unref?.();
				}
				return snapshot;
			};

			self.open(
				async () => {
					// Validate the profile/host key on activation; expired entries read as empty.
					sync();
				},
				() => {
					clearExpiryTimer();
				},
			);
			// Re-scope the visible cache when the configured host or profile changes; stale CLI work is invalidated.
			self.on(store.config, () => {
				// Cache keys are JSON arrays beginning with [ownerKey, ...]; invalidate every key for this owner.
				const prefix = `[${JSON.stringify(ownerKey)},`;
				for (const cacheKey of new Set([...refreshSignals.keys(), ...inspectSignals.keys()])) {
					if (cacheKey.startsWith(prefix)) {
						bumpEpoch(cacheKey);
						bumpInspectEpoch(cacheKey);
					}
				}
				sync();
			});

			return {
				apps: self.derive([appsState], ([now]) => now.apps),
				loadedAt: self.derive([appsState], ([now]) => now.loadedAt),
				expiresAt: self.derive([appsState], ([now]) => now.expiresAt),
				refresh: async ({ lazy }) => {
					ensureOwner();
					const cfg = store.config.value;
					const cacheKey = key();
					// Epoch lives under the cache key so a profile switch cannot collide with in-flight work.
					const signal = signalOf(refreshSignals, cacheKey);
					const epoch = signal.epoch;
					// Even a fresh autocomplete mount must not retry a failed or paused CLI call.
					if (lazy) {
						if (signal.manualOnly)
							return { apps: [], loadedAt: 0, expiresAt: 0, notice: "Refresh the inventory manually." };
						const fresh = cached();
						if (fresh.loadedAt) return { ...fresh, apps: [...fresh.apps], notice: "" };
					}
					const pending = refreshInFlight.get(cacheKey);
					if (pending && pending.epoch === epoch) return await pending.promise;
					const task = (async (): Promise<ExecutorAppsRefresh> => {
						const run = appRunner(cfg);
						const discovered = await discoverApps(run);
						// Clear/profile switch during the CLI call invalidates this refresh; never resurrect old inventory.
						if (signal.epoch !== epoch || key() !== cacheKey) {
							return { apps: [], loadedAt: 0, expiresAt: 0, notice: "App inventory changed; refresh again." };
						}
						const now = Date.now();
						signal.manualOnly = !discovered.ok;
						if (!discovered.ok) {
							// Failed refreshes never retain stale inventory for inline matching.
							appsCache.delete(cacheKey);
							bumpDataVersion(cacheKey);
							sync();
							return { apps: [], loadedAt: 0, expiresAt: 0, notice: discovered.notice };
						}
						const expiresAt = now + APP_INVENTORY_TTL_MS;
						storeAppsSnapshot({ key: cacheKey, apps: discovered.apps, loadedAt: now, expiresAt });
						bumpDataVersion(cacheKey);
						const snapshot = sync();
						return {
							apps: [...snapshot.apps],
							loadedAt: snapshot.loadedAt,
							expiresAt: snapshot.expiresAt,
							notice: discovered.notice,
						};
					})();
					const promise = task.finally(() => {
						if (refreshInFlight.get(cacheKey)?.promise === promise) refreshInFlight.delete(cacheKey);
					});
					refreshInFlight.set(cacheKey, { promise, epoch });
					return await promise;
				},
				inspect: async ({ slug }) => {
					ensureOwner();
					const safe = safeSlug(slug);
					if (!safe) return { slug: "", tools: [], skills: [], notice: "App unavailable." };
					const cfg = store.config.value;
					const cacheKey = key();
					const flightKey = JSON.stringify([cacheKey, safe]);
					const inspectEpoch = signalOf(inspectSignals, cacheKey).epoch;
					const dataVersion = signalOf(refreshSignals, cacheKey).dataVersion;
					const pending = inspectInFlight.get(flightKey);
					if (pending && pending.epoch === inspectEpoch) return await pending.promise;
					const task = (async (): Promise<ExecutorAppInspection> => {
						const current = cached();
						if (!current.apps.some((app) => app.slug === safe)) {
							return { slug: safe, tools: [], skills: [], notice: "App unavailable in the current inventory." };
						}
						const run = appRunner(cfg, { timeoutMs: APP_INSPECTION_SKILLS_TIMEOUT_MS });
						const inspected = await inspectApp(safe, run);
						// Discard inspection results if the cache was cleared, refreshed, or profile-switched meanwhile
						// (even if the same slug is present again).
						if (
							signalOf(inspectSignals, cacheKey).epoch !== inspectEpoch ||
							signalOf(refreshSignals, cacheKey).dataVersion !== dataVersion ||
							key() !== cacheKey
						) {
							return { slug: safe, tools: [], skills: [], notice: "App inventory changed; inspect again." };
						}
						const after = cached();
						if (!after.apps.some((app) => app.slug === safe)) {
							return { slug: safe, tools: [], skills: [], notice: "App unavailable in the current inventory." };
						}
						return inspected;
					})();
					const promise = task.finally(() => {
						if (inspectInFlight.get(flightKey)?.promise === promise) inspectInFlight.delete(flightKey);
					});
					inspectInFlight.set(flightKey, { promise, epoch: inspectEpoch });
					return await promise;
				},
				clear: async () => {
					ensureOwner();
					const cacheKey = key();
					bumpEpoch(cacheKey);
					bumpInspectEpoch(cacheKey);
					// Also invalidate pending flights for any profile prefix under this owner.
					const prefix = `[${JSON.stringify(ownerKey)},`;
					for (const signalKey of new Set([...refreshSignals.keys(), ...inspectSignals.keys()])) {
						if (signalKey.startsWith(prefix)) {
							bumpEpoch(signalKey);
							bumpInspectEpoch(signalKey);
						}
					}
					appsCache.delete(cacheKey);
					sync();
					return true;
				},
			};
		},
		{
			admit: (_params, principal, self) => {
				if (principal.kind === "server") return constant(allow({ isOwner: true }));
				if (principal.kind === "person") {
					const access = self.get(OwnerAccess, { callerKey: callerKey(principal) });
					return self.derive(
						[access.owner],
						([isOwner]): Admission<{ isOwner: boolean }> =>
							isOwner === true
								? allow({ isOwner: true })
								: deny("executor: only the Pi owner may discover Executor apps"),
					);
				}
				return constant(deny("executor: only the Pi owner may discover Executor apps"));
			},
		},
	);

	host.serve(
		ExecutorBridge,
		(_params, _principal, admitted, self) => {
			const store = self.get(ExecutorStore, {});
			const canConfigure = constant(admitted.isOwner);

			const ensureOwner = () => {
				if (!admitted.isOwner) {
					throw forbidden("executor: only the Pi owner may manage Executor settings or sign-in");
				}
			};

			const probeStatus = async (): Promise<ExecutorStatus> => {
				const cfg = store.config.value;
				const binary = resolveExecutorBinary(cfg.binaryPath);
				const ver = await runCliProcess(binary, ["--version"], undefined, STATUS_TIMEOUT_MS);
				if (ver.exitCode !== 0 && /ENOENT|not found|No such file/i.test(ver.stderr)) {
					return {
						installed: false,
						version: "",
						binaryPath: binary,
						authenticated: false,
						host: cfg.host || DEFAULT_EXECUTOR_HOST,
						organization: "",
						scope: "",
						detail: `Executor CLI not found at "${binary}". Install via https://executor.sh/docs/install.sh`,
						checkedAt: Date.now(),
					};
				}
				const version = ver.stdout.trim() || ver.stderr.trim();
				const args = ["whoami", "--host", cfg.host || DEFAULT_EXECUTOR_HOST];
				if (cfg.profile.trim() !== "") args.push("--profile", cfg.profile.trim());
				const who = await runCliProcess(binary, args, undefined, STATUS_TIMEOUT_MS);
				if (who.exitCode !== 0) {
					const rawDetail = (who.stderr || who.stdout || "Not signed in").trim().slice(0, 400);
					return {
						installed: true,
						version,
						binaryPath: binary,
						authenticated: false,
						host: cfg.host || DEFAULT_EXECUTOR_HOST,
						organization: "",
						scope: "",
						detail: rawDetail,
						checkedAt: Date.now(),
					};
				}
				try {
					const parsed = JSON.parse(who.stdout) as Record<string, unknown>;
					const org =
						typeof parsed.organization === "string"
							? parsed.organization
							: typeof parsed.organization === "object" &&
									parsed.organization !== null &&
									typeof (parsed.organization as Record<string, unknown>).name === "string"
								? String((parsed.organization as Record<string, unknown>).name)
								: typeof parsed.org === "string"
									? parsed.org
									: "";
					const scope =
						typeof parsed.scope === "string"
							? parsed.scope
							: typeof parsed.access === "string"
								? parsed.access
								: Array.isArray(parsed.apps)
									? `${parsed.apps.length} apps`
									: "signed in";
					return {
						installed: true,
						version,
						binaryPath: binary,
						authenticated: true,
						host: typeof parsed.host === "string" ? parsed.host : cfg.host || DEFAULT_EXECUTOR_HOST,
						organization: org,
						scope,
						detail: "",
						checkedAt: Date.now(),
					};
				} catch {
					return {
						installed: true,
						version,
						binaryPath: binary,
						authenticated: true,
						host: cfg.host || DEFAULT_EXECUTOR_HOST,
						organization: "",
						scope: "signed in",
						detail: who.stdout.trim().slice(0, 300),
						checkedAt: Date.now(),
					};
				}
			};

			return {
				config: store.config,
				canConfigure,

				status: async () => {
					ensureOwner();
					return await probeStatus();
				},

				setConfig: async (patch, ctx) => {
					ensureOwner();
					const cur = store.config.value;
					const next: ExecutorConfig = {
						host: patch.host !== undefined ? patch.host.trim() || DEFAULT_EXECUTOR_HOST : cur.host,
						binaryPath: patch.binaryPath !== undefined ? patch.binaryPath.trim() : cur.binaryPath,
						profile: patch.profile !== undefined ? patch.profile.trim() : cur.profile,
						injectPrompt: patch.injectPrompt !== undefined ? patch.injectPrompt : cur.injectPrompt,
					};
					return await store.save(next, ctx);
				},

				startLogin: async () => {
					ensureOwner();
					stopActiveLogin();
					const cfg = store.config.value;
					const binary = resolveExecutorBinary(cfg.binaryPath);
					const args = ["login", "--host", cfg.host || DEFAULT_EXECUTOR_HOST];
					if (cfg.profile.trim() !== "") args.push("--profile", cfg.profile.trim());

					const child = spawn(binary, args, {
						env: buildExecutorEnv(),
						stdio: ["pipe", "pipe", "pipe"],
					});
					const state: ExecutorLoginState = {
						active: true,
						status: "waiting_browser",
						verificationUrl: "",
						userCode: "",
						detail: "Starting Executor headless login…",
						updatedAt: Date.now(),
					};
					const entry = { child, state };
					activeLogin = entry;

					const onChunk = (buf: Buffer) => {
						const text = buf.toString("utf8");
						const parsed = parseExecutorLoginOutput(text);
						const trimmed = text.replace(ANSI_ESCAPE_RE, "").trim();
						entry.state = {
							...entry.state,
							verificationUrl: parsed.url || entry.state.verificationUrl,
							userCode: parsed.code || entry.state.userCode,
							detail: trimmed ? trimmed.slice(-300) : entry.state.detail,
							updatedAt: Date.now(),
						};
					};
					child.stdout.on("data", onChunk);
					child.stderr.on("data", onChunk);
					child.on("error", (err) => {
						entry.state = {
							...entry.state,
							active: false,
							status: "error",
							detail: err.message,
							updatedAt: Date.now(),
						};
					});
					child.on("close", (code) => {
						entry.state = {
							...entry.state,
							active: false,
							status: code === 0 ? "authenticated" : "error",
							detail:
								code === 0 ? "Signed in to Executor." : entry.state.detail || `Login exited with code ${code}`,
							updatedAt: Date.now(),
						};
					});

					await new Promise<void>((resolve) => {
						const deadline = Date.now() + 2500;
						const tick = setInterval(() => {
							if (!entry.state.active || entry.state.verificationUrl !== "" || Date.now() >= deadline) {
								clearInterval(tick);
								resolve();
							}
						}, 100);
						tick.unref();
					});
					return entry.state;
				},

				loginState: async () => {
					ensureOwner();
					return activeLogin ? activeLogin.state : idleLoginState();
				},

				stopLogin: async () => {
					ensureOwner();
					return stopActiveLogin();
				},

				runCli: async ({ subcommand, args, stdin }, ctx) => {
					if (!admitted.isOwner) {
						if (!admitted.isWorker || !admitted.session) {
							throw forbidden("executor: only the owner or an exclusive owner session may call Executor");
						}
						await store.verifyExclusiveOwner({ session: admitted.session }, ctx);
					}
					if (!ALLOWED_SUBCOMMANDS.has(subcommand)) {
						throw invalid("args", `executor: subcommand "${subcommand}" is not allowed`);
					}
					for (const arg of args) {
						const flag = arg.split("=", 1)[0] ?? arg;
						if (DISALLOWED_FLAGS.has(flag)) {
							throw invalid("args", `executor: flag "${flag}" is controlled by server configuration`);
						}
					}
					const cfg = store.config.value;
					const binary = resolveExecutorBinary(cfg.binaryPath);
					const fullArgs = [subcommand, "--host", cfg.host || DEFAULT_EXECUTOR_HOST];
					if (cfg.profile.trim() !== "") fullArgs.push("--profile", cfg.profile.trim());
					fullArgs.push(...args);
					return await runCliProcess(binary, fullArgs, stdin, CLI_TIMEOUT_MS);
				},
			};
		},
		{ admit: bridgeAccess },
	);
});
