// Zero-dependency HTTP & local Unix-socket client for the Pi Roam v1 API (`/x/roam-api/v1`).
// Safe by default:
// - When `socketPath` (`PIROAM_LOCAL_SOCKET`) is supplied, speaks directly over the host's
//   `0600` per-turn Unix socket with zero API keys and zero external URLs.
// - Over HTTP(S), rejects plaintext non-loopback HTTP unless explicitly allowed, disables
//   redirects (so bearer tokens never leak on redirect), and never prints the API key.

import http from "node:http";

export class RoamApiError extends Error {
	constructor(message, { status = 0, code = "request_failed", retryAfterMs } = {}) {
		super(message);
		this.name = "RoamApiError";
		this.status = status;
		this.code = code;
		this.retryAfterMs = retryAfterMs;
	}
}

function isLoopbackHost(hostname) {
	const h = hostname.toLowerCase();
	return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]";
}

export function normalizeBaseUrl(rawUrl, { allowInsecureHttp = false } = {}) {
	if (!rawUrl || typeof rawUrl !== "string") {
		throw new RoamApiError("Missing PIROAM_API_URL (e.g. https://roam.example.org)", {
			code: "missing_url",
		});
	}
	const trimmed = rawUrl.trim().replace(/\/+$/, "");
	let parsed;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new RoamApiError(`Invalid PIROAM_API_URL: ${trimmed}`, { code: "invalid_url" });
	}
	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		throw new RoamApiError(`Unsupported URL protocol: ${parsed.protocol}`, { code: "invalid_url" });
	}
	if (parsed.protocol === "http:" && !allowInsecureHttp && !isLoopbackHost(parsed.hostname)) {
		throw new RoamApiError(
			"Refusing to send API key over plaintext HTTP to a non-loopback host. Use HTTPS or set PIROAM_API_ALLOW_INSECURE_HTTP=1.",
			{ code: "insecure_transport" },
		);
	}
	// Accept either origin ("https://roam.example.org") or full prefix (".../x/roam-api/v1").
	if (parsed.pathname.endsWith("/x/roam-api/v1")) {
		return `${parsed.origin}${parsed.pathname}`;
	}
	const basePath = parsed.pathname === "/" ? "" : parsed.pathname;
	return `${parsed.origin}${basePath}/x/roam-api/v1`;
}

export class RoamApiClient {
	/**
	 * @param {{
	 *   baseUrl?: string;
	 *   apiKey?: string;
	 *   socketPath?: string;
	 *   timeoutMs?: number;
	 *   allowInsecureHttp?: boolean;
	 *   fetchImpl?: typeof globalThis.fetch;
	 * }} [options]
	 */
	constructor({
		baseUrl = process.env.PIROAM_API_URL,
		apiKey = process.env.PIROAM_API_KEY,
		socketPath = "",
		timeoutMs = 30_000,
		allowInsecureHttp = process.env.PIROAM_API_ALLOW_INSECURE_HTTP === "1",
		fetchImpl = globalThis.fetch,
	} = {}) {
		this.timeoutMs = timeoutMs;
		this._fetch = fetchImpl;
		const localSock = typeof socketPath === "string" ? socketPath.trim() : "";
		if (localSock) {
			this.socketPath = localSock;
			this.baseUrl = "unix:///x/roam-api/v1";
			this._apiKey = "";
			return;
		}
		this.socketPath = "";
		this.baseUrl = normalizeBaseUrl(baseUrl, { allowInsecureHttp });
		if (!apiKey || typeof apiKey !== "string" || !apiKey.trim()) {
			throw new RoamApiError("Missing PIROAM_API_KEY (mint one in Settings -> API (v1)).", {
				code: "missing_api_key",
			});
		}
		this._apiKey = apiKey.trim();
	}

	async _requestSocket(method, cleanPath, { query, body, timeoutMs, expectText }) {
		const params = new URLSearchParams();
		if (query && typeof query === "object") {
			for (const [k, v] of Object.entries(query)) {
				if (v === undefined || v === null || v === "") continue;
				params.set(k, String(v));
			}
		}
		const qs = params.toString();
		const reqPath = `/x/roam-api/v1${cleanPath}${qs ? `?${qs}` : ""}`;
		const headers = {
			accept: expectText ? "*/*" : "application/json",
		};
		let payload;
		if (body !== undefined) {
			payload = JSON.stringify(body);
			headers["content-type"] = "application/json";
			headers["content-length"] = String(Buffer.byteLength(payload));
		}
		const ms = timeoutMs ?? this.timeoutMs;
		const { status, contentType, text } = await new Promise((resolve, reject) => {
			const req = http.request(
				{
					socketPath: this.socketPath,
					method,
					path: reqPath,
					headers,
				},
				(res) => {
					const chunks = [];
					res.on("data", (c) => chunks.push(c));
					res.on("end", () => {
						resolve({
							status: res.statusCode ?? 0,
							contentType: String(res.headers["content-type"] ?? ""),
							text: Buffer.concat(chunks).toString("utf8"),
						});
					});
				},
			);
			const timer = setTimeout(() => {
				req.destroy(
					new RoamApiError(`Request timed out after ${ms}ms (${method} ${cleanPath})`, {
						code: "timeout",
					}),
				);
			}, ms);
			req.on("error", (err) => {
				clearTimeout(timer);
				if (err instanceof RoamApiError) {
					reject(err);
					return;
				}
				const msg = err instanceof Error ? err.message : String(err);
				reject(
					new RoamApiError(`Local socket error (${method} ${cleanPath}): ${msg}`, {
						code: "network_error",
					}),
				);
			});
			req.on("close", () => clearTimeout(timer));
			if (payload !== undefined) req.write(payload);
			req.end();
		});

		if (status < 200 || status >= 300) {
			let code = `http_${status}`;
			let message = `HTTP ${status} (${method} ${cleanPath})`;
			let retryAfterMs;
			if (contentType.includes("application/json")) {
				try {
					const parsed = JSON.parse(text);
					if (parsed?.error) {
						code = parsed.error.code ?? code;
						message = parsed.error.message ?? message;
						retryAfterMs = parsed.error.retryAfterMs;
					}
				} catch {
					// fall back to generic error
				}
			}
			throw new RoamApiError(message, { status, code, retryAfterMs });
		}

		if (expectText || !contentType.includes("application/json")) {
			return text;
		}
		return JSON.parse(text);
	}

	async request(method, path, { query, body, timeoutMs, expectText = false } = {}) {
		const cleanPath = path.startsWith("/") ? path : `/${path}`;
		if (this.socketPath) {
			return await this._requestSocket(method, cleanPath, { query, body, timeoutMs, expectText });
		}

		const url = new URL(`${this.baseUrl}${cleanPath}`);
		if (query && typeof query === "object") {
			for (const [k, v] of Object.entries(query)) {
				if (v === undefined || v === null || v === "") continue;
				url.searchParams.set(k, String(v));
			}
		}

		const headers = {
			authorization: `Bearer ${this._apiKey}`,
			accept: expectText ? "*/*" : "application/json",
		};
		let payload;
		if (body !== undefined) {
			headers["content-type"] = "application/json";
			payload = JSON.stringify(body);
		}

		const controller = new AbortController();
		const ms = timeoutMs ?? this.timeoutMs;
		const timer = setTimeout(() => controller.abort(), ms);
		let res;
		try {
			res = await this._fetch(url.toString(), {
				method,
				headers,
				body: payload,
				redirect: "error",
				signal: controller.signal,
			});
		} catch (err) {
			if (err && typeof err === "object" && err.name === "AbortError") {
				throw new RoamApiError(`Request timed out after ${ms}ms (${method} ${cleanPath})`, {
					code: "timeout",
				});
			}
			const msg = err instanceof Error ? err.message : String(err);
			throw new RoamApiError(`Network error (${method} ${cleanPath}): ${msg}`, {
				code: "network_error",
			});
		} finally {
			clearTimeout(timer);
		}

		const ct = res.headers.get("content-type") ?? "";
		if (!res.ok) {
			let code = `http_${res.status}`;
			let message = `HTTP ${res.status} (${method} ${cleanPath})`;
			let retryAfterMs;
			if (ct.includes("application/json")) {
				try {
					const parsed = await res.json();
					if (parsed?.error) {
						code = parsed.error.code ?? code;
						message = parsed.error.message ?? message;
						retryAfterMs = parsed.error.retryAfterMs;
					}
				} catch {
					// fall back to generic error
				}
			}
			throw new RoamApiError(message, { status: res.status, code, retryAfterMs });
		}

		if (expectText || !ct.includes("application/json")) {
			return await res.text();
		}
		return await res.json();
	}

	get(path, opts) {
		return this.request("GET", path, opts);
	}

	post(path, body, opts) {
		return this.request("POST", path, { ...opts, body });
	}

	put(path, body, opts) {
		return this.request("PUT", path, { ...opts, body });
	}

	patch(path, body, opts) {
		return this.request("PATCH", path, { ...opts, body });
	}

	delete(path, opts) {
		return this.request("DELETE", path, opts);
	}
}
