export declare class RoamApiError extends Error {
	status: number;
	code: string;
	retryAfterMs?: number;
	constructor(message: string, opts?: { status?: number; code?: string; retryAfterMs?: number });
}

export declare function normalizeBaseUrl(rawUrl: string | undefined, opts?: { allowInsecureHttp?: boolean }): string;

export declare class RoamApiClient {
	baseUrl: string;
	socketPath: string;
	timeoutMs: number;
	constructor(opts?: {
		baseUrl?: string;
		apiKey?: string;
		socketPath?: string;
		timeoutMs?: number;
		allowInsecureHttp?: boolean;
		fetchImpl?: typeof globalThis.fetch;
	});
	request(
		method: string,
		path: string,
		opts?: { query?: Record<string, unknown>; body?: unknown; timeoutMs?: number; expectText?: boolean },
	): Promise<unknown>;
	get(
		path: string,
		opts?: { query?: Record<string, unknown>; timeoutMs?: number; expectText?: boolean },
	): Promise<unknown>;
	post(path: string, body?: unknown, opts?: { query?: Record<string, unknown>; timeoutMs?: number }): Promise<unknown>;
	put(path: string, body?: unknown, opts?: { query?: Record<string, unknown>; timeoutMs?: number }): Promise<unknown>;
	patch(
		path: string,
		body?: unknown,
		opts?: { query?: Record<string, unknown>; timeoutMs?: number },
	): Promise<unknown>;
	delete(path: string, opts?: { query?: Record<string, unknown>; timeoutMs?: number }): Promise<unknown>;
}
