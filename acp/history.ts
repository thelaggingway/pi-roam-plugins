import type { AcpSessionId, AcpTranscriptItem } from "./contract.ts";

/** Parse a local thing identifier only. Never fetch a supplied link or take authority from its workspace. */
export function historyId(input: string): AcpSessionId {
	const value = input.trim();
	const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
	if (uuid.test(value)) return value as AcpSessionId;
	if (/^https?:\/\//i.test(value)) {
		const match = /^\/-\/acp\/([^/]+)(?:\/([^/]+))?\/?$/.exec(new URL(value).pathname);
		if (match?.[1] && uuid.test(match[1]) && (!match[2] || uuid.test(match[2]))) return match[1] as AcpSessionId;
	}
	throw new Error("Expected an ACP session ID or Ascend ACP link.");
}

export function historyPage(rows: readonly AcpTranscriptItem[], before = rows.length, limit = 10) {
	const end = Math.max(0, Math.min(rows.length, before));
	const start = Math.max(0, end - Math.min(20, Math.max(1, limit)));
	return {
		before: start,
		hasEarlier: start > 0,
		turns: rows.slice(start, end).map(({ role, text, status, tools, createdAt }) => ({
			role,
			status,
			createdAt,
			text: text.slice(0, 2000),
			truncated: text.length > 2000,
			toolCount: tools.length,
			failedTools: tools.filter((t) => t.status === "failed").length,
		})),
	};
}
