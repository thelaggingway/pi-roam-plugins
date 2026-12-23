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
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	DEFAULT_EXECUTOR_HOST,
	ExecutorBridge,
	type ExecutorCliResult,
	ExecutorConfig,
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

export default defineFacet((host) => {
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
