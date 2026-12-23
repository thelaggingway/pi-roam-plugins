// InstaBox REST API client and local `instabox` CLI auth probe.
// Strictly follows the live InstaBox OpenAPI v1 spec (`https://api.instabox.sh/v1/openapi.json`):
// - `POST /v1/machines`: `templateId`, `snapshotId`, `autoSuspendAfterSeconds`, `Idempotency-Key`.
// - `POST /v1/machines/{id}/suspend|resume|start` & `DELETE /v1/machines/{id}`: `Idempotency-Key` + HTTP 202 async
//   operation polling (`GET /v1/operations/{id}`, top-level `state: queued | running | succeeded | failed`).
// - `POST /v1/machines/{id}/ssh-tokens`: supports `{ background, ttlSeconds }`, parses `backgroundActive` and `hostKeyFingerprint`.
// - `GET /v1/machines/{id}/connection-info`: parses `hostTrust` (`{ type, publicKey, principals }`) for strict `known_hosts`.
// - Auth: sends `X-API-Key` for `ibk_*` Vault/env API keys and `Authorization: Bearer <accessToken>` for local CLI sessions,
//   respects CLI stored server URL when no custom base override is set, and refreshes once via `instabox whoami` on HTTP 401.
// NEVER logs or persists API keys, Bearer tokens, or SSH bearer tokens.

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { CloudState } from "./contract.ts";
import type { AuthMode, CliAuthStatus } from "./own.ts";

const execFileAsync = promisify(execFile);

/** Default production InstaBox API origin. */
export const DEFAULT_INSTABOX_API_URL = "https://api.instabox.sh";

/** InstaBox machine shape returned by REST API. */
export type InstaboxApiMachine = {
	readonly id: string;
	readonly name: string;
	readonly state: CloudState;
	readonly templateId?: string;
	readonly snapshotId?: string;
	readonly autoSuspendAfterSeconds?: number;
	readonly sshHost?: string;
	readonly sshPort?: number;
};

/** Async operation response from InstaBox REST API (top-level `id`/`operationId` and `state`). */
export type InstaboxOperation = {
	readonly id: string;
	readonly state: "queued" | "running" | "succeeded" | "failed";
	readonly machineId?: string;
	readonly type?: string;
	readonly error?: string;
	readonly machine?: InstaboxApiMachine;
};

/** Short-lived SSH token minted by `POST /v1/machines/{id}/ssh-tokens`. */
export type InstaboxSshToken = {
	readonly id?: string;
	readonly token: string;
	readonly host: string;
	readonly port: number;
	readonly expiresAt?: string;
	readonly hostKeyFingerprint?: string;
	readonly background?: boolean;
	readonly backgroundActive?: boolean;
};

/** Host trust record returned by `GET /v1/machines/{id}/connection-info`. */
export type InstaboxHostTrust = {
	readonly type: string;
	readonly publicKey: string;
	readonly principals: readonly string[];
};

/** Connection info returned by `GET /v1/machines/{id}/connection-info`. */
export type InstaboxConnectionInfo = {
	readonly machineId: string;
	readonly host: string;
	readonly port: number;
	readonly username?: string;
	readonly hostTrust?: InstaboxHostTrust;
};

/** Error raised by InstaBox REST API requests. */
export class InstaboxApiError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(message: string, status: number, code = "api_error") {
		super(message);
		this.name = "InstaboxApiError";
		this.status = status;
		this.code = code;
	}
}

/** Normalized InstaBox state strings -> `CloudState`. */
export function normalizeCloudState(raw: unknown): CloudState {
	if (typeof raw !== "string") return "unknown";
	const value = raw.toLowerCase();
	switch (value) {
		case "running":
		case "ready":
		case "started":
			return "running";
		case "suspended":
		case "suspending":
		case "paused":
		case "sleeping":
			return "suspended";
		case "stopped":
		case "stopping":
		case "halted":
		case "deleted":
		case "deleting":
			return "stopped";
		case "provisioning":
		case "starting":
		case "creating":
		case "resuming":
		case "queued":
			return "provisioning";
		case "quarantined":
		case "error":
			return "quarantined";
		default:
			return "unknown";
	}
}

/** Resolves the local `instabox` CLI binary (overridable in tests via `INSTABOX_CLI_BIN`). */
function cliBin(): string {
	return process.env.INSTABOX_CLI_BIN || "instabox";
}

/** Probes local `instabox` CLI sign-in without waking any VM (also refreshes CLI OAuth session tokens). */
export async function probeCliAuth(): Promise<CliAuthStatus> {
	try {
		const { stdout } = await execFileAsync(cliBin(), ["whoami", "--json", "--quiet"], {
			timeout: 5_000,
			env: { ...process.env, INSTABOX_NO_UPDATE_CHECK: "1", INSTABOX_NO_TELEMETRY: "1" },
		});
		const parsed = JSON.parse(stdout) as Record<string, unknown>;
		const user =
			typeof parsed.username === "string"
				? parsed.username
				: typeof parsed.email === "string"
					? parsed.email
					: typeof parsed.user === "string"
						? parsed.user
						: "cli-user";
		return { authenticated: true, user, detail: "Authenticated via local instabox CLI." };
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		return { authenticated: false, user: "", detail: `CLI not authenticated: ${detail}` };
	}
}

/** Credential loaded from local `instabox` CLI config or environment. */
type ResolvedCliAuth = {
	readonly kind: "api-key" | "bearer";
	readonly token: string;
	readonly serverUrl?: string;
};

/** Reads local `instabox` CLI credentials (`accessToken` -> Bearer, `ibk_*` -> X-API-Key) and optional stored server URL. */
export async function readCliAuth(): Promise<ResolvedCliAuth | undefined> {
	if (process.env.INSTABOX_API_KEY) {
		return {
			kind: "api-key",
			token: process.env.INSTABOX_API_KEY,
			...(process.env.INSTABOX_API_URL || process.env.INSTABOX_SERVER
				? { serverUrl: (process.env.INSTABOX_API_URL || process.env.INSTABOX_SERVER)?.replace(/\/+$/, "") }
				: {}),
		};
	}

	const candidates = process.env.INSTABOX_CREDENTIALS_FILE
		? [process.env.INSTABOX_CREDENTIALS_FILE]
		: [
				join(homedir(), ".config", "instabox", "credentials.json"),
				join(homedir(), ".config", "instabox", "auth.json"),
			];

	for (const path of candidates) {
		try {
			const raw = await readFile(path, "utf8");
			const parsed = JSON.parse(raw) as Record<string, unknown>;
			const serverRaw =
				parsed.serverUrl ?? parsed.server_url ?? parsed.server ?? parsed.apiUrl ?? parsed.api_url ?? parsed.baseUrl;
			const serverUrl =
				typeof serverRaw === "string" && serverRaw.trim().length > 0
					? serverRaw.trim().replace(/\/+$/, "")
					: undefined;

			// Prefer explicit API key if present as `apiKey` / `api_key`.
			const apiKey = parsed.apiKey ?? parsed.api_key;
			if (typeof apiKey === "string" && apiKey.length > 0) {
				return {
					kind: "api-key",
					token: apiKey,
					...(serverUrl !== undefined ? { serverUrl } : {}),
				};
			}

			// Otherwise CLI session OAuth token (`accessToken` / `access_token` / `token`) -> Authorization: Bearer!
			const access = parsed.accessToken ?? parsed.access_token ?? parsed.token;
			if (typeof access === "string" && access.length > 0) {
				return {
					kind: access.startsWith("ibk_") ? "api-key" : "bearer",
					token: access,
					...(serverUrl !== undefined ? { serverUrl } : {}),
				};
			}
		} catch {
			// Ignore missing/unreadable credential files.
		}
	}
	return undefined;
}

/** Options to create a client bound to one request's resolved settings & optional Vault API key. */
export type InstaboxClientOptions = {
	readonly apiBaseUrl: string;
	readonly authMode: AuthMode;
	readonly apiKey?: string;
	readonly pollIntervalMs?: number;
	readonly operationTimeoutMs?: number;
};

/** REST client for InstaBox `/v1` endpoints. */
export class InstaboxClient {
	readonly #configuredBaseUrl: string;
	readonly #authMode: AuthMode;
	readonly #apiKey: string | undefined;
	readonly #pollIntervalMs: number;
	readonly #operationTimeoutMs: number;

	constructor(options: InstaboxClientOptions) {
		this.#configuredBaseUrl = options.apiBaseUrl.replace(/\/+$/, "");
		this.#authMode = options.authMode;
		this.#apiKey = options.apiKey;
		this.#pollIntervalMs = options.pollIntervalMs ?? 50;
		this.#operationTimeoutMs = options.operationTimeoutMs ?? 30_000;
	}

	/** Provision a new InstaBox sandbox with OpenAPI fields (`templateId`, `vcpus`, `memMiB`, `autoSuspendAfterSeconds`) and `Idempotency-Key`. */
	async createMachine(
		input: {
			readonly githubSecret?: boolean;
			readonly name?: string;
			readonly templateId?: string;
			readonly snapshotId?: string;
			readonly vcpus?: number;
			readonly memMiB?: number;
			readonly autoSuspendAfterSeconds?: number;
			readonly metadata?: Record<string, string>;
		},
		idempotencyKey: string,
		signal?: AbortSignal,
	): Promise<InstaboxApiMachine> {
		const res = await this.#request<Record<string, unknown>>("POST", "/v1/machines", {
			body: {
				secrets: input.githubSecret ? ["GH_TOKEN"] : [],
				...(input.name ? { name: input.name } : {}),
				...(input.templateId ? { templateId: input.templateId } : {}),
				...(input.snapshotId ? { snapshotId: input.snapshotId } : {}),
				...(input.vcpus !== undefined ? { vcpus: input.vcpus } : {}),
				...(input.memMiB !== undefined ? { memMiB: input.memMiB } : {}),
				...(input.autoSuspendAfterSeconds !== undefined
					? { autoSuspendAfterSeconds: input.autoSuspendAfterSeconds }
					: {}),
				...(input.metadata ? { metadata: input.metadata } : {}),
			},
			headers: { "Idempotency-Key": idempotencyKey },
			signal,
		});
		const op = parseOperation(res);
		if (op !== undefined) {
			const done = op.state === "succeeded" ? op : await this.waitOperation(op.id, signal);
			if (done.machine !== undefined) return done.machine;
			const id = done.machineId ?? (typeof res.machineId === "string" ? res.machineId : "");
			if (id !== "") return this.getMachine(id, signal);
		}
		return parseMachine(res.machine ?? res);
	}

	/** Passively lists machines (never wakes any sandbox). */
	async listMachines(signal?: AbortSignal): Promise<InstaboxApiMachine[]> {
		const res = await this.#request<Record<string, unknown>>("GET", "/v1/machines", { signal });
		const rows = Array.isArray(res) ? res : Array.isArray(res.machines) ? res.machines : [];
		return rows.map((row) => parseMachine(row));
	}

	/** Passively inspects one machine's current cloud state (never wakes). */
	async getMachine(cloudMachineId: string, signal?: AbortSignal): Promise<InstaboxApiMachine> {
		const res = await this.#request<Record<string, unknown>>(
			"GET",
			`/v1/machines/${encodeURIComponent(cloudMachineId)}`,
			{ signal },
		);
		return parseMachine(res.machine ?? res);
	}

	/** Polls `GET /v1/operations/{id}` until top-level `state` reaches `succeeded` (or throws on `failed`). */
	async waitOperation(operationId: string, signal?: AbortSignal): Promise<InstaboxOperation> {
		const deadline = Date.now() + this.#operationTimeoutMs;
		for (;;) {
			const res = await this.#request<Record<string, unknown>>(
				"GET",
				`/v1/operations/${encodeURIComponent(operationId)}`,
				{ signal },
			);
			const op = parseOperation(res);
			if (op === undefined) {
				throw new InstaboxApiError(`Invalid operation payload for ${operationId}`, 502, "invalid_operation");
			}
			if (op.state === "succeeded") return op;
			if (op.state === "failed") {
				throw new InstaboxApiError(op.error ?? `Operation ${operationId} failed`, 500, "operation_failed");
			}
			if (Date.now() >= deadline) {
				throw new InstaboxApiError(`Timed out waiting for operation ${operationId}`, 504, "operation_timeout");
			}
			await sleep(this.#pollIntervalMs, signal);
		}
	}

	/** Explicitly suspends/pauses a sandbox (requires `Idempotency-Key` + polls async operation). */
	async suspendMachine(
		cloudMachineId: string,
		idempotencyKey: string,
		signal?: AbortSignal,
	): Promise<InstaboxApiMachine> {
		const res = await this.#request<Record<string, unknown>>(
			"POST",
			`/v1/machines/${encodeURIComponent(cloudMachineId)}/suspend`,
			{
				headers: { "Idempotency-Key": idempotencyKey },
				signal,
			},
		);
		const op = parseOperation(res);
		if (op !== undefined) {
			const done = op.state === "succeeded" ? op : await this.waitOperation(op.id, signal);
			if (done.machine !== undefined) return done.machine;
		}
		if (res.machine !== undefined) return parseMachine(res.machine);
		return this.getMachine(cloudMachineId, signal);
	}

	/** Explicitly wakes a `suspended` sandbox via `/resume` (requires `Idempotency-Key` + polls operation). */
	async resumeMachine(
		cloudMachineId: string,
		idempotencyKey: string,
		signal?: AbortSignal,
	): Promise<InstaboxApiMachine> {
		return this.#wakeViaAction(cloudMachineId, "resume", idempotencyKey, signal);
	}

	/** Explicitly starts a `stopped` sandbox via `/start` (requires `Idempotency-Key` + polls operation). */
	async startMachine(
		cloudMachineId: string,
		idempotencyKey: string,
		signal?: AbortSignal,
	): Promise<InstaboxApiMachine> {
		return this.#wakeViaAction(cloudMachineId, "start", idempotencyKey, signal);
	}

	async #wakeViaAction(
		cloudMachineId: string,
		action: "resume" | "start",
		idempotencyKey: string,
		signal?: AbortSignal,
	): Promise<InstaboxApiMachine> {
		const res = await this.#request<Record<string, unknown>>(
			"POST",
			`/v1/machines/${encodeURIComponent(cloudMachineId)}/${action}`,
			{
				headers: { "Idempotency-Key": idempotencyKey },
				signal,
			},
		);
		const op = parseOperation(res);
		let machine: InstaboxApiMachine | undefined;
		if (op !== undefined) {
			const done = op.state === "succeeded" ? op : await this.waitOperation(op.id, signal);
			machine = done.machine;
		}
		if (machine === undefined) {
			machine =
				res.machine !== undefined ? parseMachine(res.machine) : await this.getMachine(cloudMachineId, signal);
		}
		if (machine.state === "running") return machine;
		const deadline = Date.now() + this.#operationTimeoutMs;
		while (Date.now() < deadline) {
			await sleep(this.#pollIntervalMs, signal);
			const latest = await this.getMachine(cloudMachineId, signal);
			if (latest.state === "running") return latest;
		}
		throw new InstaboxApiError(
			`Machine ${cloudMachineId} did not reach running state after ${action}`,
			504,
			`${action}_timeout`,
		);
	}

	/**
	 * Mints a short-lived SSH token via `POST /v1/machines/{id}/ssh-tokens`.
	 * For passive connections, pass `{ background: true, ttlSeconds: 3600 }` and inspect `backgroundActive`.
	 */
	async createSshToken(
		cloudMachineId: string,
		options: { readonly background?: boolean; readonly ttlSeconds?: number; readonly name?: string } = {},
		signal?: AbortSignal,
	): Promise<InstaboxSshToken> {
		const body: Record<string, unknown> = {};
		if (options.background !== undefined) body.background = options.background;
		if (options.ttlSeconds !== undefined) body.ttlSeconds = options.ttlSeconds;
		if (options.name !== undefined) body.name = options.name;

		const res = await this.#request<Record<string, unknown>>(
			"POST",
			`/v1/machines/${encodeURIComponent(cloudMachineId)}/ssh-tokens`,
			{ body, signal },
		);
		const token = typeof res.token === "string" ? res.token : "";
		if (token === "") {
			throw new InstaboxApiError("InstaBox API did not return an SSH token", 502, "missing_ssh_token");
		}
		return {
			...(typeof res.id === "string" ? { id: res.id } : {}),
			token,
			host: typeof res.host === "string" ? res.host : "ssh.instabox.sh",
			port: typeof res.port === "number" ? res.port : 22,
			...(typeof res.expiresAt === "string" ? { expiresAt: res.expiresAt } : {}),
			...(typeof res.hostKeyFingerprint === "string" ? { hostKeyFingerprint: res.hostKeyFingerprint } : {}),
			...(typeof res.background === "boolean" ? { background: res.background } : {}),
			...(typeof res.backgroundActive === "boolean" ? { backgroundActive: res.backgroundActive } : {}),
		};
	}

	/** Fetches SSH gateway connection & `hostTrust` (`type`, `publicKey`, `principals`) passively. */
	async getConnectionInfo(cloudMachineId: string, signal?: AbortSignal): Promise<InstaboxConnectionInfo> {
		const res = await this.#request<Record<string, unknown>>(
			"GET",
			`/v1/machines/${encodeURIComponent(cloudMachineId)}/connection-info`,
			{ signal },
		);
		const rawTrust =
			typeof res.hostTrust === "object" && res.hostTrust !== null
				? (res.hostTrust as Record<string, unknown>)
				: undefined;
		const hostTrust: InstaboxHostTrust | undefined =
			rawTrust !== undefined && typeof rawTrust.publicKey === "string" && rawTrust.publicKey.trim().length > 0
				? {
						type: typeof rawTrust.type === "string" ? rawTrust.type : "host-key",
						publicKey: rawTrust.publicKey.trim(),
						principals: Array.isArray(rawTrust.principals)
							? rawTrust.principals.filter((p): p is string => typeof p === "string" && p.length > 0)
							: [],
					}
				: undefined;
		return {
			machineId: typeof res.machineId === "string" ? res.machineId : cloudMachineId,
			host: typeof res.host === "string" ? res.host : "ssh.instabox.sh",
			port: typeof res.port === "number" ? res.port : 22,
			...(typeof res.username === "string" ? { username: res.username } : {}),
			...(hostTrust !== undefined ? { hostTrust } : {}),
		};
	}

	/** Acquires or refreshes an idempotent activity lease for a VM-bound tool task. */
	async putActivityLease(
		cloudMachineId: string,
		taskId: string,
		ttlSeconds: number,
		signal?: AbortSignal,
	): Promise<{ readonly id: string; readonly machineId: string; readonly expiresAt?: string }> {
		const res = await this.#request<Record<string, unknown>>(
			"PUT",
			`/v1/machines/${encodeURIComponent(cloudMachineId)}/activity-leases/${encodeURIComponent(taskId)}`,
			{
				body: { ttlSeconds },
				signal,
			},
		);
		return {
			id: typeof res.id === "string" ? res.id : taskId,
			machineId: typeof res.machineId === "string" ? res.machineId : cloudMachineId,
			...(typeof res.expiresAt === "string" ? { expiresAt: res.expiresAt } : {}),
		};
	}

	/** Releases an activity lease when a VM-bound tool task finishes or fails. */
	async deleteActivityLease(cloudMachineId: string, taskId: string, signal?: AbortSignal): Promise<void> {
		await this.#request(
			"DELETE",
			`/v1/machines/${encodeURIComponent(cloudMachineId)}/activity-leases/${encodeURIComponent(taskId)}`,
			{ signal, allowNotFound: true },
		);
	}

	/**
	 * Deletes a cloud VM with `X-Confirm-Delete` and `Idempotency-Key`.
	 * Polls the returned HTTP 202 operation until `state === "succeeded"` — NEVER treats 202 alone as completion!
	 */
	async deleteMachine(
		cloudMachineId: string,
		idempotencyKey: string,
		signal?: AbortSignal,
	): Promise<{ readonly deleted: boolean; readonly operationId?: string }> {
		const { status, data } = await this.#requestWithStatus<Record<string, unknown>>(
			"DELETE",
			`/v1/machines/${encodeURIComponent(cloudMachineId)}`,
			{
				headers: {
					"X-Confirm-Delete": cloudMachineId,
					"Idempotency-Key": idempotencyKey,
				},
				signal,
			},
		);
		const op = parseOperation(data);
		if (status === 202) {
			if (op === undefined) {
				throw new InstaboxApiError(
					`DELETE /v1/machines/${cloudMachineId} returned 202 without an operation ID to poll`,
					502,
					"missing_delete_operation",
				);
			}
			const done = op.state === "succeeded" ? op : await this.waitOperation(op.id, signal);
			return { deleted: done.state === "succeeded", operationId: done.id };
		}
		if (op !== undefined && op.state !== "succeeded") {
			const done = await this.waitOperation(op.id, signal);
			return { deleted: done.state === "succeeded", operationId: done.id };
		}
		return { deleted: true, ...(op !== undefined ? { operationId: op.id } : {}) };
	}

	async #request<T = unknown>(
		method: string,
		path: string,
		options: {
			readonly body?: unknown;
			readonly headers?: Record<string, string>;
			readonly signal?: AbortSignal;
			readonly allowNotFound?: boolean;
		} = {},
	): Promise<T> {
		const { data } = await this.#requestWithStatus<T>(method, path, options);
		return data;
	}

	async #requestWithStatus<T = unknown>(
		method: string,
		path: string,
		options: {
			readonly body?: unknown;
			readonly headers?: Record<string, string>;
			readonly signal?: AbortSignal;
			readonly allowNotFound?: boolean;
		} = {},
		retried401 = false,
	): Promise<{ readonly status: number; readonly data: T }> {
		const resolved = await this.#resolveAuthAndBaseUrl();
		const headers: Record<string, string> = {
			Accept: "application/json",
			...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
			...options.headers,
			...resolved.headers,
		};

		const response = await fetch(`${resolved.baseUrl}${path}`, {
			method,
			headers,
			...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
			...(options.signal !== undefined ? { signal: options.signal } : {}),
		});

		// On HTTP 401 when using local CLI session auth, refresh once via `instabox whoami` and retry!
		if (response.status === 401 && !retried401 && resolved.usedCliAuth) {
			await probeCliAuth();
			return this.#requestWithStatus<T>(method, path, options, true);
		}

		if (options.allowNotFound && response.status === 404) {
			return { status: 404, data: {} as T };
		}
		const text = await response.text();
		let parsed: Record<string, unknown> = {};
		if (text.length > 0) {
			try {
				parsed = JSON.parse(text) as Record<string, unknown>;
			} catch {
				parsed = { message: text };
			}
		}
		if (!response.ok) {
			const errObj =
				typeof parsed.error === "object" && parsed.error !== null
					? (parsed.error as Record<string, unknown>)
					: parsed;
			const msg =
				typeof errObj.message === "string"
					? errObj.message
					: `InstaBox API ${method} ${path} failed with HTTP ${response.status}`;
			const code = typeof errObj.code === "string" ? errObj.code : `http_${response.status}`;
			throw new InstaboxApiError(msg, response.status, code);
		}
		return { status: response.status, data: parsed as T };
	}

	async #resolveAuthAndBaseUrl(): Promise<{
		readonly baseUrl: string;
		readonly headers: Record<string, string>;
		readonly usedCliAuth: boolean;
	}> {
		const hasCustomBase = this.#configuredBaseUrl.length > 0 && this.#configuredBaseUrl !== DEFAULT_INSTABOX_API_URL;

		// Explicit Vault API key (takes precedence in `api-key` and `both` modes) -> X-API-Key.
		if (this.#authMode === "api-key" || (this.#authMode === "both" && this.#apiKey)) {
			if (this.#apiKey) {
				return {
					baseUrl: this.#configuredBaseUrl || DEFAULT_INSTABOX_API_URL,
					headers: { "X-API-Key": this.#apiKey },
					usedCliAuth: false,
				};
			}
		}

		// Local `instabox` CLI fallback (`cli` or `both` without Vault key):
		// - Session `accessToken` -> `Authorization: Bearer <accessToken>`
		// - API key (`ibk_*` or `apiKey`) -> `X-API-Key: <key>`
		// - Uses CLI's stored server URL when no custom base URL override is configured.
		if (this.#authMode === "cli" || this.#authMode === "both") {
			const cli = await readCliAuth();
			if (cli !== undefined) {
				const baseUrl = hasCustomBase
					? this.#configuredBaseUrl
					: (cli.serverUrl ?? this.#configuredBaseUrl) || DEFAULT_INSTABOX_API_URL;
				const headers: Record<string, string> =
					cli.kind === "bearer" ? { Authorization: `Bearer ${cli.token}` } : { "X-API-Key": cli.token };
				return { baseUrl, headers, usedCliAuth: true };
			}
		}

		return {
			baseUrl: this.#configuredBaseUrl || DEFAULT_INSTABOX_API_URL,
			headers: {},
			usedCliAuth: false,
		};
	}
}

function parseMachine(raw: unknown): InstaboxApiMachine {
	const rec = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
	const tplObj =
		typeof rec.template === "object" && rec.template !== null ? (rec.template as Record<string, unknown>) : undefined;
	const snapObj =
		typeof rec.snapshot === "object" && rec.snapshot !== null ? (rec.snapshot as Record<string, unknown>) : undefined;
	const templateId =
		typeof rec.templateId === "string"
			? rec.templateId
			: typeof tplObj?.id === "string"
				? tplObj.id
				: typeof rec.template === "string"
					? rec.template
					: undefined;
	const snapshotId =
		typeof rec.snapshotId === "string"
			? rec.snapshotId
			: typeof snapObj?.id === "string"
				? snapObj.id
				: typeof rec.snapshot_id === "string"
					? rec.snapshot_id
					: undefined;
	const autoSuspendAfterSeconds =
		typeof rec.autoSuspendAfterSeconds === "number"
			? rec.autoSuspendAfterSeconds
			: typeof rec.autoSuspendSeconds === "number"
				? rec.autoSuspendSeconds
				: undefined;
	return {
		id: typeof rec.id === "string" ? rec.id : "",
		name: typeof rec.name === "string" ? rec.name : typeof rec.id === "string" ? rec.id : "",
		state: normalizeCloudState(rec.state ?? rec.status),
		...(templateId !== undefined ? { templateId } : {}),
		...(snapshotId !== undefined ? { snapshotId } : {}),
		...(autoSuspendAfterSeconds !== undefined ? { autoSuspendAfterSeconds } : {}),
		...(typeof rec.sshHost === "string" ? { sshHost: rec.sshHost } : {}),
		...(typeof rec.sshPort === "number" ? { sshPort: rec.sshPort } : {}),
	};
}

/**
 * Parses an InstaBox OpenAPI operation from top-level response fields:
 * `{ id | operationId, state: "queued" | "running" | "succeeded" | "failed", machineId, type, error, machine }`.
 */
function parseOperation(raw: unknown): InstaboxOperation | undefined {
	if (typeof raw !== "object" || raw === null) return undefined;
	const rec = raw as Record<string, unknown>;
	const id =
		typeof rec.operationId === "string" && rec.operationId.length > 0 && isOperationState(rec.state)
			? rec.operationId
			: typeof rec.id === "string" && isOperationState(rec.state)
				? rec.id
				: undefined;
	if (id === undefined) return undefined;
	const state = rec.state as InstaboxOperation["state"];
	const errObj =
		typeof rec.error === "object" && rec.error !== null ? (rec.error as Record<string, unknown>) : undefined;
	const errorText =
		typeof rec.error === "string" ? rec.error : typeof errObj?.message === "string" ? errObj.message : undefined;
	const machine = typeof rec.machine === "object" && rec.machine !== null ? parseMachine(rec.machine) : undefined;
	return {
		id,
		state,
		...(typeof rec.machineId === "string" ? { machineId: rec.machineId } : {}),
		...(typeof rec.type === "string" ? { type: rec.type } : {}),
		...(errorText !== undefined ? { error: errorText } : {}),
		...(machine !== undefined ? { machine } : {}),
	};
}

function isOperationState(value: unknown): value is InstaboxOperation["state"] {
	return value === "queued" || value === "running" || value === "succeeded" || value === "failed";
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(signal.reason);
			return;
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		timer.unref();
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal?.reason);
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}
