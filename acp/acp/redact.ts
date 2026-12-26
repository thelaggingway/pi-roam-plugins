// Secret-scrubbing helper applied to subprocess stderr tails, probe errors, and persisted error messages.
// Redacts Bearer tokens, common API key formats, OAuth query params, JSON secret fields, and auth URLs.

const REDACTED = "[REDACTED]";

const SECRET_PATTERNS: readonly { readonly regex: RegExp; readonly replace: string }[] = [
	// Authorization: Bearer <token> or standalone Bearer <token>
	{ regex: /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, replace: `$1${REDACTED}` },
	// JSON secret/token/key/password fields
	{
		regex: /("(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|token|secret|password|authorization|client[_-]?secret)"\s*:\s*")([^"]+)(")/gi,
		replace: `$1${REDACTED}$3`,
	},
	// Query string auth params (?code=..., &token=..., &api_key=..., etc.)
	{
		regex: /([?&](?:code|token|access_token|refresh_token|id_token|api_key|key|secret|state)=)[^&\s"'<>]+/gi,
		replace: `$1${REDACTED}`,
	},
	// OAuth / auth / login / device URLs
	{
		regex: /https?:\/\/[^\s"'<>]*(?:oauth|authorize|auth|login|device|token)[^\s"'<>]*/gi,
		replace: "[REDACTED_URL]",
	},
	// Common API key / OAuth token prefixes (OpenAI/Mistral sk-*, Google AIza* / ya29.*, InstaBox ibk_*, GitHub ghp_*)
	{ regex: /\bsk-[A-Za-z0-9._-]{8,}\b/g, replace: REDACTED },
	{ regex: /\bAIza[0-9A-Za-z_-]{16,}\b/g, replace: REDACTED },
	{ regex: /\bya29\.[0-9A-Za-z._-]{12,}\b/g, replace: REDACTED },
	{ regex: /\bibk_[A-Za-z0-9._-]{8,}\b/g, replace: REDACTED },
	{ regex: /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g, replace: REDACTED },
	{ regex: /github_pat_[A-Za-z0-9_]{12,}/g, replace: REDACTED },
	// Key=value env/header assignments for sensitive names
	{
		regex: /\b((?:PIROAM_API_KEY|EXECUTOR_API_KEY|INSTABOX_API_KEY|GH_TOKEN|GITHUB_TOKEN|MISTRAL_API_KEY|GEMINI_API_KEY|ACP_API_KEY|API_KEY|ACCESS_TOKEN|REFRESH_TOKEN|AUTH_TOKEN)\s*=\s*)[^\s"'`]+/gi,
		replace: `$1${REDACTED}`,
	},
];

/** Redacts potential credentials, tokens, API keys, and auth URLs from diagnostic text. */
export function redactSecrets(input: string): string {
	if (!input) return "";
	let out = input;
	for (const { regex, replace } of SECRET_PATTERNS) {
		out = out.replace(regex, replace);
	}
	return out;
}
