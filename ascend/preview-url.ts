// Pure URL validation & normalization for Ascend's lightweight Preview side pane.
// Strictly allows only http:// and https:// URLs (refuses javascript:, data:, file:, blob:, etc.).

/** Normalizes a user-entered preview address to a safe http(s) URL, or `undefined` if invalid/unsafe. */
export function normalizePreviewUrl(raw: string): string | undefined {
	const trimmed = raw.trim();
	if (trimmed === "") return undefined;
	// Refuse any explicit non-http(s) scheme immediately.
	const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed);
	if (scheme !== null && scheme[1]!.toLowerCase() !== "http" && scheme[1]!.toLowerCase() !== "https") {
		// Allow bare host:port shorthand like `localhost:3000` or `127.0.0.1:8080`.
		if (!/^(localhost|127\.0\.0\.1|\[::1\]|\d{1,3}(?:\.\d{1,3}){3}):\d+/i.test(trimmed)) {
			return undefined;
		}
	}
	const candidate = /^https?:\/\//i.test(trimmed)
		? trimmed
		: /^(localhost|127\.0\.0\.1|\[::1\]|\d{1,3}(?:\.\d{1,3}){3})(:\d+)?(\/|$)/i.test(trimmed)
			? `http://${trimmed}`
			: `https://${trimmed}`;
	try {
		const parsed = new URL(candidate);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
		if (!parsed.hostname) return undefined;
		return parsed.href;
	} catch {
		return undefined;
	}
}
