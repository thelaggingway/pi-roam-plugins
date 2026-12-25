import type { ProposalMcpServerConfig } from "../proposal-mcp.server.ts";
// Full JSON-RPC 2.0 NDJSON ACP v1 client over `AcpTransport`.
// Requests ACP `protocolVersion: 1` (matching both `agy 1.6.1` and `vibe-acp 3.2.7`), handles
// session/update streaming, live session/request_permission (including interaction_* questions),
// elicitation/create (including qN + qN_other fields), thought_level & legacy thinking config options,
// usage_update (including cost & _meta metrics), _session/retrying, and -31001 rate limits.

import { maxBytes, maxFiles } from "../attachments.ts";
import type {
	AcpCapabilities,
	AcpConfigChoice,
	AcpConfigOption,
	AcpElicitationField,
	AcpImage,
	AcpModeInfo,
	AcpModelInfo,
	AcpPendingElicitation,
	AcpPendingPermission,
	AcpPermissionOption,
	AcpToolDiff,
	AcpUsageMetrics,
} from "../contract.ts";
import type { AcpTransport, TransportCloseInfo } from "./transport.ts";

const DEFAULT_RPC_TIMEOUT_MS = 20_000;
export const ACP_RATE_LIMIT_ERROR_CODE = -31001;

export class AcpRpcError extends Error {
	readonly code: number;
	readonly data: unknown;
	readonly isRateLimit: boolean;

	constructor(code: number, message: string, data?: unknown) {
		const isRateLimit = code === ACP_RATE_LIMIT_ERROR_CODE;
		const display = isRateLimit
			? `Rate limited by ACP agent (${code}): ${message}`
			: `ACP RPC error (${code}): ${message}`;
		super(display);
		this.name = "AcpRpcError";
		this.code = code;
		this.data = data;
		this.isRateLimit = isRateLimit;
	}
}

export type AcpInitializeResult = {
	readonly protocolVersion: number;
	readonly agentInfo: { readonly name: string; readonly title?: string; readonly version: string };
	readonly capabilities: AcpCapabilities;
	readonly authMethods: readonly { readonly id: string; readonly name: string; readonly description?: string }[];
};

export type AcpSessionOpenedResult = {
	readonly sessionId: string;
	readonly models: AcpModelInfo[];
	readonly currentModel: string;
	readonly modes: AcpModeInfo[];
	readonly currentMode: string;
	readonly configOptions: AcpConfigOption[];
	readonly thoughtLevel: string;
};

export type AcpPermissionAnswer =
	| { readonly outcome: "selected"; readonly optionId: string; readonly answer?: string }
	| { readonly outcome: "cancelled" };

export type AcpElicitationAnswer = {
	readonly action: "accept" | "decline" | "cancel";
	readonly content?: Record<string, string | boolean | number>;
};

export type AcpNormalizedUpdate =
	| { readonly kind: "message_chunk"; readonly text: string }
	| { readonly kind: "thought_chunk"; readonly text: string }
	| {
			readonly kind: "tool_call";
			readonly id: string;
			readonly title: string;
			readonly toolKind: string;
			readonly status: string;
			readonly input: string;
			readonly output: string;
			readonly diffs: AcpToolDiff[];
	  }
	| { readonly kind: "config_options"; readonly configOptions: AcpConfigOption[]; readonly thoughtLevel?: string }
	| { readonly kind: "current_mode"; readonly mode: string }
	| { readonly kind: "usage"; readonly usage: Partial<AcpUsageMetrics> }
	| { readonly kind: "retrying"; readonly message: string };

export type AcpClientHooks = {
	readonly onUpdate?: (sessionId: string, update: AcpNormalizedUpdate) => void;
	readonly onPermissionRequest?: (sessionId: string, request: AcpPendingPermission) => Promise<AcpPermissionAnswer>;
	readonly onElicitationRequest?: (sessionId: string, request: AcpPendingElicitation) => Promise<AcpElicitationAnswer>;
	readonly onClose?: (info: TransportCloseInfo) => void;
};

type PendingCall = {
	readonly resolve: (result: unknown) => void;
	readonly reject: (err: Error) => void;
	readonly timer: ReturnType<typeof setTimeout> | undefined;
};

type PendingInbound = {
	readonly rpcId: string | number;
	readonly kind: "permission" | "elicitation";
	readonly cancel: () => void;
};

/** JSON-RPC 2.0 ACP client managing requests, notifications, and live agent-to-client prompts. */
export class AcpClient {
	readonly #transport: AcpTransport;
	readonly #hooks: AcpClientHooks;
	readonly #rpcTimeoutMs: number;
	#nextId = 1;
	#canImage = false;
	readonly #pendingCalls = new Map<number, PendingCall>();
	readonly #pendingInbound = new Map<string, PendingInbound>();
	#capabilities: AcpCapabilities = {
		protocolVersion: 0,
		loadSession: false,
		resumeSession: false,
		forkSession: false,
		closeSession: false,
	};

	constructor(transport: AcpTransport, hooks: AcpClientHooks = {}, options?: { readonly rpcTimeoutMs?: number }) {
		this.#transport = transport;
		this.#hooks = hooks;
		this.#rpcTimeoutMs = options?.rpcTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;

		this.#transport.onLine((line) => this.#onLine(line));
		this.#transport.onClose((info) => this.#onClose(info));
	}

	get closed(): boolean {
		return this.#transport.closed;
	}

	get capabilities(): AcpCapabilities {
		return this.#capabilities;
	}

	stderrTail(): string {
		return this.#transport.stderrTail();
	}

	/**
	 * Performs ACP v1 `initialize` (`protocolVersion: 1`, matching `agy 1.6.1` and `vibe-acp 3.2.7`).
	 * Advertises `fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { form: {} }`.
	 */
	async initialize(
		clientInfo: { readonly name: string; readonly version: string },
		options?: { readonly clientMeta?: Record<string, unknown> },
	): Promise<AcpInitializeResult> {
		const raw = asRecord(
			await this.#request("initialize", {
				protocolVersion: 1,
				clientInfo,
				clientCapabilities: {
					fs: { readTextFile: false, writeTextFile: false },
					terminal: false,
					elicitation: { form: {} },
					...(options?.clientMeta ? { _meta: options.clientMeta } : {}),
				},
			}),
		);

		const protocolVersion = readInt(raw.protocolVersion, 0);
		if (protocolVersion !== 1) {
			throw new Error(`Unsupported ACP protocolVersion: ${protocolVersion} (expected ACP v1)`);
		}

		const capsRaw = asRecord(raw.agentCapabilities);
		this.#canImage = asRecord(capsRaw.promptCapabilities ?? capsRaw.prompt_capabilities).image === true;
		const sessionCaps = asRecord(capsRaw.sessionCapabilities ?? capsRaw.session_capabilities);
		const loadSession = Boolean(capsRaw.loadSession ?? capsRaw.load_session ?? sessionCaps.load);
		const resumeSession = Boolean(sessionCaps.resume);
		const forkSession = Boolean(sessionCaps.fork);
		const closeSession = Boolean(sessionCaps.close);

		this.#capabilities = {
			protocolVersion,
			loadSession,
			resumeSession,
			forkSession,
			closeSession,
		};

		const infoRaw = asRecord(raw.agentInfo);
		const agentInfo = {
			name: readString(infoRaw.name, "unknown"),
			...(typeof infoRaw.title === "string" && infoRaw.title.length > 0 ? { title: infoRaw.title } : {}),
			version: readString(infoRaw.version, ""),
		};

		const authMethods = Array.isArray(raw.authMethods)
			? raw.authMethods.map((item) => {
					const m = asRecord(item);
					return {
						id: readString(m.id, ""),
						name: readString(m.name, readString(m.id, "")),
						...(typeof m.description === "string" ? { description: m.description } : {}),
					};
				})
			: [];

		return {
			protocolVersion,
			agentInfo,
			capabilities: this.#capabilities,
			authMethods,
		};
	}

	/** Calls ACP `authenticate` (e.g., Mistral Vibe `browser-auth-delegated` start/complete). */
	async authenticate(params: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>> {
		return asRecord(await this.#request("authenticate", params, timeoutMs));
	}

	/** Creates a fresh ACP session in `cwd`. */
	async newSession(cwd: string, mcpServers: ProposalMcpServerConfig[] = []): Promise<AcpSessionOpenedResult> {
		const raw = asRecord(await this.#request("session/new", { cwd, mcpServers }));
		return parseSessionOpened(raw);
	}

	/**
	 * Reconnects to an existing ACP session, preferring `session/resume` over `session/load`.
	 */
	async resumeOrLoadSession(
		sessionId: string,
		cwd: string,
		mcpServers: ProposalMcpServerConfig[] = [],
	): Promise<AcpSessionOpenedResult> {
		if (this.#capabilities.resumeSession) {
			try {
				const raw = asRecord(await this.#request("session/resume", { sessionId, cwd, mcpServers }));
				const parsed = parseSessionOpened(raw, sessionId);
				return parsed;
			} catch (err) {
				if (!(err instanceof AcpRpcError && err.code === -32601) || !this.#capabilities.loadSession) {
					throw err;
				}
			}
		}
		if (this.#capabilities.loadSession) {
			const raw = asRecord(await this.#request("session/load", { sessionId, cwd, mcpServers }));
			return parseSessionOpened(raw, sessionId);
		}
		if (mcpServers.length) throw new Error("This client cannot resume with delegation. Start a new session instead.");
		return this.newSession(cwd);
	}

	/** Forks an existing ACP session when advertised by agentCapabilities. */
	async forkSession(sessionId: string, cwd: string): Promise<AcpSessionOpenedResult> {
		if (!this.#capabilities.forkSession) {
			throw new Error("ACP agent does not advertise session/fork");
		}
		const raw = asRecord(await this.#request("session/fork", { sessionId, cwd, mcpServers: [] }));
		return parseSessionOpened(raw);
	}

	checkImages(images: readonly AcpImage[]) {
		if (!images.length) return;
		if (!this.#canImage)
			throw new Error("This ACP agent does not support image prompts. Remove the images or switch agents.");
		if (
			images.length > maxFiles ||
			images.reduce((sum, i) => sum + i.data.length, 0) > 4 * (Math.ceil(maxBytes / 3) + maxFiles - 1)
		)
			throw new Error("Image attachments exceed the limit.");
		let total = 0;
		for (const { data, mimeType } of images) {
			const bytes = Buffer.from(data, "base64");
			total += bytes.length;
			const valid =
				mimeType === "image/png"
					? bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
					: mimeType === "image/jpeg"
						? bytes.subarray(0, 3).toString("hex") === "ffd8ff"
						: bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP";
			if (!valid || data !== bytes.toString("base64") || total > maxBytes)
				throw new Error("Invalid or oversized image attachment.");
		}
	}
	/** Sends a user prompt turn (no short RPC timeout; bounded by cancel or process exit). */
	async prompt(
		sessionId: string,
		text: string,
		images: readonly AcpImage[] = [],
	): Promise<{ readonly stopReason: string; readonly usage?: Partial<AcpUsageMetrics> }> {
		this.checkImages(images);
		const raw = asRecord(
			await this.#request(
				"session/prompt",
				{
					sessionId,
					prompt: [
						{ type: "text", text },
						...images.map(({ mimeType, data }) => ({ type: "image", mimeType, data })),
					],
				},
				0,
			),
		);
		const usageRaw = raw.usage !== undefined ? parseUsage(asRecord(raw.usage), asRecord(raw._meta)) : undefined;
		return {
			stopReason: readString(raw.stopReason, "end_turn"),
			...(usageRaw !== undefined ? { usage: usageRaw } : {}),
		};
	}

	/**
	 * Cancels all pending inbound permission/elicitation requests and sends `session/cancel`.
	 */
	cancel(sessionId: string): void {
		for (const [key, pending] of [...this.#pendingInbound.entries()]) {
			this.#pendingInbound.delete(key);
			pending.cancel();
		}
		if (!this.#transport.closed && sessionId.length > 0) {
			this.#notify("session/cancel", { sessionId });
		}
	}

	/** Switches model via `session/set_model` (or `session/set_config_option` fallback). */
	async setModel(sessionId: string, modelId: string): Promise<AcpConfigOption[] | undefined> {
		try {
			await this.#request("session/set_model", { sessionId, modelId });
			return undefined;
		} catch (err) {
			if (err instanceof AcpRpcError && err.code === -32601) {
				return this.setConfigOption(sessionId, "model", modelId);
			}
			throw err;
		}
	}

	/** Switches mode via `session/set_mode`. */
	async setMode(sessionId: string, modeId: string): Promise<void> {
		await this.#request("session/set_mode", { sessionId, modeId });
	}

	/** Updates an ACP session config option (`thought_level`, `thinking`, `model`, `mode`, etc.). */
	async setConfigOption(sessionId: string, configId: string, value: string): Promise<AcpConfigOption[] | undefined> {
		const raw = asRecord(
			await this.#request("session/set_config_option", {
				sessionId,
				configId,
				value,
			}),
		);
		if (Array.isArray(raw.configOptions)) {
			return parseConfigOptions(raw.configOptions);
		}
		return undefined;
	}

	async close(): Promise<void> {
		for (const [key, pending] of [...this.#pendingInbound.entries()]) {
			this.#pendingInbound.delete(key);
			pending.cancel();
		}
		await this.#transport.close();
	}

	#request(method: string, params: Record<string, unknown>, timeoutMs: number = this.#rpcTimeoutMs): Promise<unknown> {
		if (this.#transport.closed) {
			return Promise.reject(new Error(`ACP transport closed before ${method}`));
		}
		const id = this.#nextId++;
		return new Promise((resolve, reject) => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			if (timeoutMs > 0) {
				timer = setTimeout(() => {
					if (this.#pendingCalls.delete(id)) {
						reject(new Error(`ACP request "${method}" timed out after ${timeoutMs}ms`));
					}
				}, timeoutMs);
				timer.unref();
			}
			this.#pendingCalls.set(id, { resolve, reject, timer });
			try {
				this.#transport.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
			} catch (err) {
				if (timer !== undefined) clearTimeout(timer);
				this.#pendingCalls.delete(id);
				reject(err instanceof Error ? err : new Error(String(err)));
			}
		});
	}

	#notify(method: string, params: Record<string, unknown>): void {
		if (this.#transport.closed) return;
		try {
			this.#transport.write(JSON.stringify({ jsonrpc: "2.0", method, params }));
		} catch {
			// Ignore notification write errors on close.
		}
	}

	#sendResult(id: string | number, result: unknown): void {
		if (this.#transport.closed) return;
		try {
			this.#transport.write(JSON.stringify({ jsonrpc: "2.0", id, result }));
		} catch {
			// Ignore write errors if process already exited.
		}
	}

	#sendError(id: string | number, code: number, message: string): void {
		if (this.#transport.closed) return;
		try {
			this.#transport.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }));
		} catch {
			// Ignore write errors if process already exited.
		}
	}

	#onLine(line: string): void {
		let parsed: unknown;
		try {
			parsed = JSON.parse(line);
		} catch {
			return;
		}
		const msg = asRecord(parsed);

		// Response to one of our outgoing requests.
		if (msg.id !== undefined && msg.method === undefined) {
			const id = typeof msg.id === "number" ? msg.id : Number(msg.id);
			const call = this.#pendingCalls.get(id);
			if (!call) return;
			this.#pendingCalls.delete(id);
			if (call.timer !== undefined) clearTimeout(call.timer);

			if (msg.error !== undefined) {
				const errObj = asRecord(msg.error);
				call.reject(
					new AcpRpcError(
						readInt(errObj.code, -32000),
						readString(errObj.message, "Unknown ACP error"),
						errObj.data,
					),
				);
			} else {
				call.resolve(msg.result);
			}
			return;
		}

		// Incoming request from agent -> client (expects response).
		if (typeof msg.method === "string" && msg.id !== undefined) {
			const rpcId = typeof msg.id === "number" || typeof msg.id === "string" ? msg.id : String(msg.id);
			void this.#handleInboundRequest(rpcId, msg.method, asRecord(msg.params));
			return;
		}

		// Incoming notification from agent -> client.
		if (typeof msg.method === "string") {
			this.#handleNotification(msg.method, asRecord(msg.params));
		}
	}

	async #handleInboundRequest(rpcId: string | number, method: string, params: Record<string, unknown>): Promise<void> {
		const sessionId = readString(params.sessionId, "");
		if (method === "session/request_permission") {
			const requestKey = `perm-${String(rpcId)}`;
			const req = parsePermissionRequest(requestKey, params);

			if (!this.#hooks.onPermissionRequest) {
				// Never auto-approve permissions!
				this.#sendResult(rpcId, { outcome: { outcome: "cancelled" } });
				return;
			}

			let settled = false;
			const respond = (answer: AcpPermissionAnswer) => {
				if (settled) return;
				settled = true;
				this.#pendingInbound.delete(requestKey);
				if (answer.outcome === "selected") {
					this.#sendResult(rpcId, {
						outcome: {
							outcome: "selected",
							optionId: answer.optionId,
							...(answer.answer !== undefined ? { answer: answer.answer } : {}),
						},
					});
				} else {
					this.#sendResult(rpcId, { outcome: { outcome: "cancelled" } });
				}
			};

			this.#pendingInbound.set(requestKey, {
				rpcId,
				kind: "permission",
				cancel: () => respond({ outcome: "cancelled" }),
			});

			try {
				const answer = await this.#hooks.onPermissionRequest(sessionId, req);
				respond(answer);
			} catch {
				respond({ outcome: "cancelled" });
			}
			return;
		}

		if (method === "elicitation/create") {
			const requestKey = `elicit-${String(rpcId)}`;
			const req = parseElicitationRequest(requestKey, params);

			if (!this.#hooks.onElicitationRequest) {
				this.#sendResult(rpcId, { action: "cancel" });
				return;
			}

			let settled = false;
			const respond = (answer: AcpElicitationAnswer) => {
				if (settled) return;
				settled = true;
				this.#pendingInbound.delete(requestKey);
				if (answer.action === "accept") {
					this.#sendResult(rpcId, { action: "accept", content: answer.content ?? {} });
				} else {
					this.#sendResult(rpcId, { action: answer.action });
				}
			};

			this.#pendingInbound.set(requestKey, {
				rpcId,
				kind: "elicitation",
				cancel: () => respond({ action: "cancel" }),
			});

			try {
				const answer = await this.#hooks.onElicitationRequest(sessionId, req);
				respond(answer);
			} catch {
				respond({ action: "cancel" });
			}
			return;
		}

		// Unknown agent-to-client request: respond with JSON-RPC Method Not Found (-32601).
		this.#sendError(rpcId, -32601, `Method not found: ${method}`);
	}

	#handleNotification(method: string, params: Record<string, unknown>): void {
		if (!this.#hooks.onUpdate) return;
		const sessionId = readString(params.sessionId, "");

		if (method === "_session/retrying") {
			const attempt = readInt(params.attempt, 1);
			const maxAttempts = readInt(params.maxAttempts ?? params.max_attempts, 0);
			const reason = readString(params.reason ?? params.message, "Retrying request");
			const suffix = maxAttempts > 0 ? ` (${attempt}/${maxAttempts})` : ` (attempt ${attempt})`;
			this.#hooks.onUpdate(sessionId, { kind: "retrying", message: `${reason}${suffix}` });
			return;
		}

		if (method !== "session/update") return;
		const update = asRecord(params.update);
		const updateType = readString(update.sessionUpdate ?? update.type, "");

		if (updateType === "agent_message_chunk") {
			const text = extractChunkText(update.content);
			if (text.length > 0) this.#hooks.onUpdate(sessionId, { kind: "message_chunk", text });
			return;
		}

		if (updateType === "agent_thought_chunk") {
			const text = extractChunkText(update.content);
			if (text.length > 0) this.#hooks.onUpdate(sessionId, { kind: "thought_chunk", text });
			return;
		}

		if (updateType === "tool_call" || updateType === "tool_call_update") {
			const id = readString(update.toolCallId ?? update.id, "tool");
			const title = readString(update.title, id);
			const toolKind = readString(update.kind, "");
			const status = readString(update.status, updateType === "tool_call" ? "in_progress" : "completed");
			const input = stringifyMaybe(update.rawInput ?? update.input);
			const { output, diffs } = parseToolContent(update.content, update.rawOutput ?? update.output);
			this.#hooks.onUpdate(sessionId, { kind: "tool_call", id, title, toolKind, status, input, output, diffs });
			return;
		}

		if (updateType === "config_option_update") {
			const configOptions = parseConfigOptions(update.configOptions);
			const thoughtLevel = findThoughtLevel(configOptions);
			this.#hooks.onUpdate(sessionId, {
				kind: "config_options",
				configOptions,
				...(thoughtLevel !== undefined ? { thoughtLevel } : {}),
			});
			return;
		}

		if (updateType === "current_mode_update") {
			const mode = readString(update.currentModeId ?? update.modeId ?? update.mode, "");
			if (mode.length > 0) this.#hooks.onUpdate(sessionId, { kind: "current_mode", mode });
			return;
		}

		if (updateType === "usage_update") {
			const usage = parseUsage(update, asRecord(update._meta ?? params._meta));
			this.#hooks.onUpdate(sessionId, { kind: "usage", usage });
		}
	}

	#onClose(info: TransportCloseInfo): void {
		const reason = info.error
			? `ACP process closed: ${info.error}`
			: `ACP process exited (code=${String(info.code)}, signal=${String(info.signal)})${info.stderrTail ? `: ${info.stderrTail}` : ""}`;

		for (const [id, call] of [...this.#pendingCalls.entries()]) {
			this.#pendingCalls.delete(id);
			if (call.timer !== undefined) clearTimeout(call.timer);
			call.reject(new Error(reason));
		}
		this.#pendingInbound.clear();
		this.#hooks.onClose?.(info);
	}
}

// --- Parsing & normalization helpers ---

function asRecord(value: unknown): Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

function readString(value: unknown, fallback: string): string {
	return typeof value === "string" ? value : fallback;
}

function readInt(value: unknown, fallback: number): number {
	return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : fallback;
}

function readNum(value: unknown, fallback: number): number {
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function stringifyMaybe(value: unknown): string {
	if (value === undefined || value === null) return "";
	if (typeof value === "string") return value;
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return String(value);
	}
}

function extractChunkText(content: unknown): string {
	if (typeof content === "string") return content;
	const obj = asRecord(content);
	if (typeof obj.text === "string") return obj.text;
	if (Array.isArray(content)) {
		return content.map((item) => (typeof item === "string" ? item : readString(asRecord(item).text, ""))).join("");
	}
	return "";
}

function parseToolContent(content: unknown, rawOutput: unknown): { output: string; diffs: AcpToolDiff[] } {
	const diffs: AcpToolDiff[] = [];
	const textParts: string[] = [];

	const items = Array.isArray(content) ? content : content !== undefined ? [content] : [];
	for (const entry of items) {
		const item = asRecord(entry);
		if (item.type === "diff") {
			const filePath = readString(item.path, "");
			const newText = readString(item.newText, "");
			const oldText = typeof item.oldText === "string" ? item.oldText : undefined;
			if (filePath.length > 0) {
				diffs.push({ path: filePath, ...(oldText !== undefined ? { oldText } : {}), newText });
			}
		} else if (item.type === "content") {
			const inner = asRecord(item.content);
			if (typeof inner.text === "string") textParts.push(inner.text);
		} else if (typeof item.text === "string") {
			textParts.push(item.text);
		}
	}

	if (textParts.length === 0 && rawOutput !== undefined) {
		const fallback = stringifyMaybe(rawOutput);
		if (fallback.length > 0) textParts.push(fallback);
	}
	return { output: textParts.join("\n"), diffs };
}

/** Normalizes ACP config options, accepting both `thought_level` and legacy `thinking` categories. */
export function parseConfigOptions(rawList: unknown): AcpConfigOption[] {
	if (!Array.isArray(rawList)) return [];
	const options: AcpConfigOption[] = [];
	for (const item of rawList) {
		const obj = asRecord(item);
		const id = readString(obj.id, "");
		if (!id) continue;
		const rawCategory = readString(obj.category, "");
		const category = rawCategory === "thinking" ? "thought_level" : rawCategory || id;
		const name = readString(obj.name, id);
		const current = readString(obj.currentValue ?? obj.current, "");
		const choices: AcpConfigChoice[] = [];

		const rawOptions = Array.isArray(obj.options) ? obj.options : [];
		for (const optItem of rawOptions) {
			const o = asRecord(optItem);
			// Handle grouped option lists ({ group, options: [...] }) as well as flat lists.
			if (Array.isArray(o.options)) {
				for (const sub of o.options) {
					const s = asRecord(sub);
					const val = readString(s.value, "");
					if (val) {
						choices.push({
							value: val,
							name: readString(s.name, val),
							...(typeof s.description === "string" ? { description: s.description } : {}),
						});
					}
				}
			} else {
				const val = readString(o.value, "");
				if (val) {
					choices.push({
						value: val,
						name: readString(o.name, val),
						...(typeof o.description === "string" ? { description: o.description } : {}),
					});
				}
			}
		}

		// Mistral Vibe legacy `field_meta.thinking_levels` support.
		const fieldMeta = asRecord(obj.field_meta ?? obj.fieldMeta ?? obj._meta);
		if (choices.length === 0 && Array.isArray(fieldMeta.thinking_levels)) {
			for (const level of fieldMeta.thinking_levels) {
				if (typeof level === "string" && level.length > 0) {
					choices.push({ value: level, name: level });
				}
			}
		}

		options.push({ id, name, category, current, choices });
	}
	return options;
}

export function findThoughtLevel(configOptions: readonly AcpConfigOption[]): string | undefined {
	const opt = configOptions.find(
		(c) =>
			c.category === "thought_level" || c.category === "thinking" || c.id === "thought_level" || c.id === "thinking",
	);
	return opt?.current;
}

function parseSessionOpened(raw: Record<string, unknown>, fallbackId = ""): AcpSessionOpenedResult {
	const sessionId = readString(raw.sessionId, fallbackId);
	const configOptions = parseConfigOptions(raw.configOptions);

	const modelsObj = asRecord(raw.models);
	const rawModels = Array.isArray(modelsObj.availableModels) ? modelsObj.availableModels : [];
	const models: AcpModelInfo[] = [];
	for (const entry of rawModels) {
		const m = asRecord(entry);
		const id = readString(m.modelId ?? m.id, "");
		if (!id) continue;
		const meta = asRecord(m.field_meta ?? m.fieldMeta ?? m._meta);
		const thinkingLevels = Array.isArray(meta.thinking_levels)
			? meta.thinking_levels.filter((x): x is string => typeof x === "string")
			: undefined;
		models.push({
			id,
			name: readString(m.name, id),
			...(typeof m.description === "string" ? { description: m.description } : {}),
			...(thinkingLevels && thinkingLevels.length > 0 ? { thoughtLevels: thinkingLevels } : {}),
		});
	}

	// Also synthesize models from a `category: "model"` config option if `raw.models` was empty.
	const modelConfig = configOptions.find((c) => c.category === "model" || c.id === "model");
	if (models.length === 0 && modelConfig) {
		for (const choice of modelConfig.choices) {
			models.push({
				id: choice.value,
				name: choice.name,
				...(choice.description !== undefined ? { description: choice.description } : {}),
			});
		}
	}

	const modesObj = asRecord(raw.modes);
	const rawModes = Array.isArray(modesObj.availableModes) ? modesObj.availableModes : [];
	const modes: AcpModeInfo[] = [];
	for (const entry of rawModes) {
		const m = asRecord(entry);
		const id = readString(m.id, "");
		if (!id) continue;
		modes.push({
			id,
			name: readString(m.name, id),
			...(typeof m.description === "string" ? { description: m.description } : {}),
		});
	}

	const modeConfig = configOptions.find((c) => c.category === "mode" || c.id === "mode");
	if (modes.length === 0 && modeConfig) {
		for (const choice of modeConfig.choices) {
			modes.push({
				id: choice.value,
				name: choice.name,
				...(choice.description !== undefined ? { description: choice.description } : {}),
			});
		}
	}

	const currentModel = readString(modelsObj.currentModelId, modelConfig?.current ?? models[0]?.id ?? "");
	const currentMode = readString(modesObj.currentModeId, modeConfig?.current ?? modes[0]?.id ?? "");
	const thoughtLevel = findThoughtLevel(configOptions) ?? "";

	// If a model advertised `field_meta.thinking_levels` but no explicit thought_level configOption was sent, synthesize one.
	if (!configOptions.some((c) => c.category === "thought_level")) {
		const activeModel = models.find((m) => m.id === currentModel) ?? models[0];
		if (activeModel?.thoughtLevels && activeModel.thoughtLevels.length > 0) {
			configOptions.push({
				id: "thought_level",
				name: "Thinking Level",
				category: "thought_level",
				current: activeModel.thoughtLevels[0] ?? "",
				choices: activeModel.thoughtLevels.map((lvl) => ({ value: lvl, name: lvl })),
			});
		}
	}

	return {
		sessionId,
		models,
		currentModel,
		modes,
		currentMode,
		configOptions,
		thoughtLevel: findThoughtLevel(configOptions) ?? thoughtLevel,
	};
}

function parsePermissionRequest(requestId: string, params: Record<string, unknown>): AcpPendingPermission {
	const toolCall = asRecord(params.toolCall);
	const rawOptions = Array.isArray(params.options) ? params.options : [];
	const options: AcpPermissionOption[] = rawOptions
		.map((item) => {
			const o = asRecord(item);
			return {
				optionId: readString(o.optionId, ""),
				name: readString(o.name, readString(o.optionId, "")),
				kind: readString(o.kind, ""),
			};
		})
		.filter((o) => o.optionId.length > 0);

	const kind = readString(toolCall.kind, "");
	const toolCallId = readString(toolCall.toolCallId, "");
	const isInteraction =
		kind.startsWith("interaction_") ||
		toolCallId.startsWith("interaction_") ||
		options.some((o) => o.optionId.startsWith("interaction_"));

	return {
		requestId,
		title: readString(toolCall.title, isInteraction ? "Agent Question" : "Permission Required"),
		description: stringifyMaybe(toolCall.rawInput ?? toolCall.content ?? params.message),
		kind,
		isInteraction,
		options,
		createdAt: Date.now(),
	};
}

function parseElicitationRequest(requestId: string, params: Record<string, unknown>): AcpPendingElicitation {
	const message = readString(params.message, "Additional input requested");
	const schema = asRecord(params.requestedSchema);
	const properties = asRecord(schema.properties);
	const requiredSet = new Set(
		Array.isArray(schema.required) ? schema.required.filter((r): r is string => typeof r === "string") : [],
	);

	// Detect Antigravity's `qN` + `qN_other` sibling pattern so the UI renders them cleanly together.
	const otherFieldNames = new Set(
		Object.keys(properties).filter((key) => key.endsWith("_other") && Object.hasOwn(properties, key.slice(0, -6))),
	);

	const fields: AcpElicitationField[] = [];
	for (const [name, propRaw] of Object.entries(properties)) {
		if (otherFieldNames.has(name)) continue;
		const prop = asRecord(propRaw);
		const enumValues = Array.isArray(prop.enum) ? prop.enum.filter((v): v is string => typeof v === "string") : [];
		const rawType = readString(prop.type, "string");
		const type: AcpElicitationField["type"] =
			enumValues.length > 0
				? "enum"
				: rawType === "boolean"
					? "boolean"
					: rawType === "number" || rawType === "integer"
						? "number"
						: "string";
		fields.push({
			name,
			label: readString(prop.title, name),
			description: readString(prop.description, ""),
			type,
			required: requiredSet.has(name),
			options: enumValues,
			allowOther: otherFieldNames.has(`${name}_other`),
		});
	}

	return {
		requestId,
		message,
		fields,
		createdAt: Date.now(),
	};
}

function parseUsage(update: Record<string, unknown>, meta: Record<string, unknown>): Partial<AcpUsageMetrics> {
	const out: Partial<AcpUsageMetrics> = {};
	const used = update.used ?? update.contextUsed;
	const size = update.size ?? update.contextSize;
	if (typeof used === "number" && Number.isFinite(used)) out.contextUsed = Math.trunc(used);
	if (typeof size === "number" && Number.isFinite(size)) out.contextSize = Math.trunc(size);

	const cost = asRecord(update.cost);
	if (typeof cost.amount === "number" && Number.isFinite(cost.amount)) {
		out.costUsd = cost.amount;
	} else if (typeof meta.costUsd === "number" && Number.isFinite(meta.costUsd)) {
		out.costUsd = meta.costUsd;
	}

	const inputTokens = meta.inputTokens ?? meta.input_tokens ?? update.inputTokens ?? update.input_tokens;
	const outputTokens = meta.outputTokens ?? meta.output_tokens ?? update.outputTokens ?? update.output_tokens;
	const cachedTokens =
		meta.cachedTokens ?? meta.cached_tokens ?? meta.cachedReadTokens ?? update.cachedTokens ?? update.cached_tokens;
	const tokensPerSecond = meta.tokensPerSecond ?? meta.tokens_per_second ?? update.tokensPerSecond;
	const durationMs =
		meta.lastTurnDurationMs ??
		meta.durationMs ??
		(typeof meta.lastTurnDuration === "number" ? Math.round(meta.lastTurnDuration * 1000) : undefined);

	if (typeof inputTokens === "number" && Number.isFinite(inputTokens)) out.inputTokens = Math.trunc(inputTokens);
	if (typeof outputTokens === "number" && Number.isFinite(outputTokens)) out.outputTokens = Math.trunc(outputTokens);
	if (typeof cachedTokens === "number" && Number.isFinite(cachedTokens)) out.cachedTokens = Math.trunc(cachedTokens);
	if (typeof tokensPerSecond === "number" && Number.isFinite(tokensPerSecond))
		out.tokensPerSecond = readNum(tokensPerSecond, 0);
	if (typeof durationMs === "number" && Number.isFinite(durationMs)) out.durationMs = Math.trunc(durationMs);

	return out;
}
