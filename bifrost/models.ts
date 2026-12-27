// Pure Bifrost `/models` normalization, parsing, and fetch helpers (no DOM, no Pi Roam server globals).

import type { Api, JsonValue, Model } from "@earendil-works/pi-roam/v1";
import type { CompatibleApi, ModelId, ModelInfo, ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";

export const BIFROST_FETCH_TIMEOUT_MS = 20_000;
export const DEFAULT_CONTEXT_WINDOW = 128_000;
export const DEFAULT_MAX_TOKENS = 16_384;

export type BifrostDiscoveredModel = {
	readonly id: ModelId;
	readonly name: string;
	readonly api: CompatibleApi;
	readonly provider: ProviderTypeId;
	readonly baseUrl: string;
	readonly reasoning: boolean;
	readonly efforts: readonly string[];
	readonly input: readonly ("text" | "image")[];
	readonly cost: {
		readonly input: number;
		readonly output: number;
		readonly cacheRead: number;
		readonly cacheWrite: number;
	};
	readonly contextWindow: number;
	readonly maxTokens: number;
};

export type ParsedBifrostCatalog = {
	readonly models: readonly BifrostDiscoveredModel[];
	readonly skippedCount: number;
};

/** Validates and normalizes a Bifrost gateway base URL (`https://host/v1`, appends `/v1` when path is empty). */
export function normalizeBaseUrl(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) throw new Error("Enter a Bifrost base URL (for example, https://api.example.com/v1).");
	let url: URL;
	try {
		url = new URL(trimmed);
	} catch {
		throw new Error("Base URL must be a valid http(s) URL.");
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new Error("Base URL must use http:// or https://.");
	}
	if (!url.hostname) {
		throw new Error("Base URL must include a hostname.");
	}
	if (url.username || url.password) {
		throw new Error("Do not put credentials inside the Base URL; use the API key field.");
	}
	url.hash = "";
	url.search = "";
	const path = url.pathname.replace(/\/+$/, "");
	url.pathname = path === "" ? "/v1" : path;
	return url.toString().replace(/\/+$/, "");
}

/** Returns the `/models` endpoint for a normalized Bifrost base URL. */
export function modelsEndpointOf(baseUrl: string): string {
	const normalized = normalizeBaseUrl(baseUrl);
	return normalized.endsWith("/models") ? normalized : `${normalized}/models`;
}

/** Extracts a readable host label for proposing a default provider name. */
export function hostLabelOf(raw: string): string | undefined {
	try {
		return new URL(normalizeBaseUrl(raw)).host || undefined;
	} catch {
		return undefined;
	}
}

/** Scrubs Bifrost virtual keys, Bearer tokens, and generic API keys from error messages before persisting. */
export function scrubBifrostError(message: string): string {
	return message
		.replace(/\bsk-bf-[A-Za-z0-9_-]{4,}\b/g, "[REDACTED]")
		.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[REDACTED]")
		.replace(/(Authorization:\s*Bearer\s+)[^\s"',]+/gi, "$1[REDACTED]")
		.replace(/(x-bf-vk[:=]\s*)[^\s"',]+/gi, "$1[REDACTED]")
		.slice(0, 500);
}

type RawRecord = Record<string, unknown>;

function asRecord(value: unknown): RawRecord | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as RawRecord) : undefined;
}

function asStringArray(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value.filter((item): item is string => typeof item === "string" && item.trim() !== "");
}

function positiveInt(value: unknown): number | undefined {
	const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
	if (!Number.isFinite(num) || num <= 0) return undefined;
	return Math.floor(num);
}

/** Converts a per-token price string/number (e.g. "0.0000007650") to $/million tokens rounded to 6 decimals. */
export function perMillion(value: unknown): number {
	const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
	if (!Number.isFinite(num) || num <= 0) return 0;
	return Math.round(num * 1_000_000 * 1_000_000) / 1_000_000;
}

function isNonChatModel(entry: RawRecord, endpoints: readonly string[]): boolean {
	const mode = typeof entry.mode === "string" ? entry.mode.toLowerCase().trim() : "";
	if (
		mode === "embedding" ||
		mode === "embeddings" ||
		mode === "image_generation" ||
		mode === "audio_transcription" ||
		mode === "audio_speech" ||
		mode === "rerank" ||
		mode === "moderation"
	) {
		return true;
	}
	if (endpoints.length > 0) {
		const hasChat = endpoints.some((ep) => /\/(chat\/completions|responses|messages)\b/i.test(ep));
		if (!hasChat) return true;
	}
	return false;
}

function apiForEndpoints(endpoints: readonly string[]): CompatibleApi {
	const hasChatCompletions = endpoints.some((ep) => /\/chat\/completions\b/i.test(ep));
	const hasResponses = endpoints.some((ep) => /\/responses\b/i.test(ep));
	if (hasResponses && !hasChatCompletions) return "openai-responses";
	return "openai-completions";
}

function parseReasoningAndEfforts(
	id: string,
	entry: RawRecord,
	supportedParams: readonly string[],
): { readonly reasoning: boolean; readonly efforts: readonly string[] } {
	const reasoningObj = asRecord(entry.reasoning);
	const rawEfforts = asStringArray(reasoningObj?.supported_efforts).map((e) => e.toLowerCase().trim());
	const toggle = reasoningObj?.toggle === true;
	const mandatory = reasoningObj?.mandatory === true;
	const hasBudget = reasoningObj?.budget_tokens !== undefined && reasoningObj?.budget_tokens !== null;
	const paramReasoning =
		supportedParams.includes("reasoning") ||
		supportedParams.includes("reasoning_effort") ||
		supportedParams.includes("include_reasoning");
	const nonNoneEfforts = rawEfforts.filter((e) => e !== "none" && e !== "off");

	const reasoning =
		nonNoneEfforts.length > 0 ||
		toggle ||
		mandatory ||
		hasBudget ||
		paramReasoning ||
		/(?:^|\/)gemini-/i.test(id) ||
		/^gemini\//i.test(id);

	if (!reasoning) {
		return { reasoning: false, efforts: ["off"] };
	}

	const mapped = new Set<string>();
	if (rawEfforts.length > 0) {
		for (const effort of rawEfforts) {
			if (effort === "none" || effort === "off") mapped.add("off");
			else if (effort === "minimal") mapped.add("minimal");
			else if (effort === "low") mapped.add("low");
			else if (effort === "medium") mapped.add("medium");
			else if (effort === "high") mapped.add("high");
			else if (effort === "xhigh" || effort === "max") mapped.add("xhigh");
		}
		if (!mandatory && toggle) mapped.add("off");
	}
	const ordered = ["off", "minimal", "low", "medium", "high", "xhigh"].filter((lvl) => mapped.has(lvl));
	return { reasoning: true, efforts: ordered };
}

function parseInputModalities(id: string, entry: RawRecord): readonly ("text" | "image")[] {
	const modalities = asRecord(entry.modalities);
	const arch = asRecord(entry.architecture);
	const explicitInputs = [
		...asStringArray(modalities?.input),
		...asStringArray(arch?.input_modalities),
		...asStringArray(entry.input_modalities),
	].map((item) => item.toLowerCase());
	if (explicitInputs.length > 0) {
		return explicitInputs.includes("image") || explicitInputs.includes("vision") ? ["text", "image"] : ["text"];
	}
	if (entry.supports_vision === true) return ["text", "image"];
	if (
		/(?:^|\/)(?:gemini|claude|gpt-4o|gpt-4\.1|gpt-5|o3|o4-mini)/i.test(id) ||
		/(?:^|[-_/])(vision|vl)(?:$|[-_/])/i.test(id)
	) {
		return ["text", "image"];
	}
	return ["text"];
}

/** Parses a Bifrost `/v1/models` payload into chat model definitions with pricing, limits, efforts, and modalities. */
export function parseBifrostModels(
	payload: unknown,
	baseUrl: string,
	providerType: ProviderTypeId,
): ParsedBifrostCatalog {
	const normalizedBase = normalizeBaseUrl(baseUrl);
	const record = asRecord(payload);
	const list = Array.isArray(payload) ? payload : Array.isArray(record?.data) ? record.data : undefined;
	if (list === undefined) {
		throw new Error("Gateway /models response did not contain a models array.");
	}

	const seen = new Set<string>();
	const models: BifrostDiscoveredModel[] = [];
	let skippedCount = 0;

	for (const item of list) {
		const entry = asRecord(item);
		const rawId = typeof entry?.id === "string" ? entry.id.trim() : "";
		if (!entry || !rawId) {
			skippedCount += 1;
			continue;
		}
		const endpoints = asStringArray(entry.endpoints);
		if (isNonChatModel(entry, endpoints)) {
			skippedCount += 1;
			continue;
		}
		if (seen.has(rawId)) continue;
		seen.add(rawId);

		const supportedParams = asStringArray(entry.supported_parameters).map((p) => p.toLowerCase());
		const pricing = asRecord(entry.pricing);
		const contextWindow =
			positiveInt(entry.context_length) ??
			positiveInt(entry.max_input_tokens) ??
			positiveInt(asRecord(entry.limit)?.context) ??
			DEFAULT_CONTEXT_WINDOW;
		const maxTokens =
			positiveInt(entry.max_output_tokens) ?? positiveInt(asRecord(entry.limit)?.output) ?? DEFAULT_MAX_TOKENS;
		const { reasoning, efforts } = parseReasoningAndEfforts(rawId, entry, supportedParams);
		const input = parseInputModalities(rawId, entry);

		models.push({
			id: rawId as ModelId,
			name: rawId,
			api: apiForEndpoints(endpoints),
			provider: providerType,
			baseUrl: normalizedBase,
			reasoning,
			efforts,
			input,
			cost: {
				input: perMillion(pricing?.prompt ?? pricing?.input),
				output: perMillion(pricing?.completion ?? pricing?.output),
				cacheRead: perMillion(pricing?.input_cache_read ?? pricing?.cache_read),
				cacheWrite: perMillion(pricing?.input_cache_write ?? pricing?.cache_write),
			},
			contextWindow,
			maxTokens,
		});
	}

	models.sort((a, b) => a.id.localeCompare(b.id));
	return { models, skippedCount };
}

/** Converts a discovered Bifrost model into pi-ai's JSON `Model` definition for `ModelDefinitions`. */
export function toPiAiModel(model: BifrostDiscoveredModel): JsonValue {
	const definition: Model<Api> = {
		id: model.id,
		name: model.name,
		api: model.api,
		provider: model.provider,
		baseUrl: model.baseUrl,
		reasoning: model.reasoning,
		input: [...model.input],
		cost: { ...model.cost },
		contextWindow: model.contextWindow,
		maxTokens: model.maxTokens,
	};
	return definition as unknown as JsonValue;
}

/** Converts a discovered Bifrost model into Pi Roam's `ModelInfo` summary row. */
export function toModelInfo(model: BifrostDiscoveredModel): ModelInfo {
	return {
		model: model.id,
		name: model.name,
		reasoning: model.reasoning,
		contextWindow: model.contextWindow,
		cost: { ...model.cost },
	};
}

/** Fetches and parses live models & metadata from a Bifrost gateway's `/models` endpoint. */
export async function fetchBifrostModels(
	baseUrl: string,
	apiKey: string,
	providerType: ProviderTypeId,
	options?: {
		readonly fetchFn?: typeof fetch;
		readonly signal?: AbortSignal;
		readonly timeoutMs?: number;
	},
): Promise<ParsedBifrostCatalog> {
	const normalizedBase = normalizeBaseUrl(baseUrl);
	const endpoint = modelsEndpointOf(normalizedBase);
	const fetchFn = options?.fetchFn ?? globalThis.fetch;
	const timeoutMs = options?.timeoutMs ?? BIFROST_FETCH_TIMEOUT_MS;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(new Error(`Timed out after ${timeoutMs}ms`)), timeoutMs);
	const onAbort = () => controller.abort(options?.signal?.reason);
	options?.signal?.addEventListener("abort", onAbort, { once: true });

	try {
		const headers: Record<string, string> = { Accept: "application/json" };
		const trimmedKey = apiKey.trim();
		if (trimmedKey) {
			headers.Authorization = `Bearer ${trimmedKey}`;
			headers["x-bf-vk"] = trimmedKey;
		}
		const response = await fetchFn(endpoint, { method: "GET", headers, signal: controller.signal });
		if (!response.ok) {
			const detail = await response.text().catch(() => "");
			const suffix = detail.trim() ? `: ${scrubBifrostError(detail.trim()).slice(0, 180)}` : "";
			throw new Error(`Bifrost /models returned HTTP ${response.status}${suffix}`);
		}
		const payload: unknown = await response.json();
		return parseBifrostModels(payload, normalizedBase, providerType);
	} catch (error) {
		const text = error instanceof Error ? error.message : String(error);
		throw new Error(scrubBifrostError(text));
	} finally {
		clearTimeout(timer);
		options?.signal?.removeEventListener("abort", onAbort);
	}
}
