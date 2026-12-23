// Context-digest builder for Side chat (BTW): parses Pi Roam's real Durable `EntryRecord` format
// (`entry.model` messages, compaction summaries, chat entries, and compact tool-call file trails)
// without ever writing to the main session's transcript or dumping raw binary/toolResult payloads.

const MAX_SNIPPET_CHARS = 700;
const MAX_TOOL_PATH_CHARS = 120;
const MAX_TOOLS_SUFFIX_CHARS = 300;
const MAX_TOTAL_CHARS = 8_000;

function clip(value: string, max: number): string {
	return value.length > max ? `${value.slice(0, Math.max(0, max - 1))}…` : value;
}

function extractTextParts(content: unknown): { readonly text: string; readonly toolHints: readonly string[] } {
	if (typeof content === "string") return { text: content.trim(), toolHints: [] };
	if (!Array.isArray(content)) return { text: "", toolHints: [] };
	const texts: string[] = [];
	const toolHints: string[] = [];
	for (const part of content) {
		if (typeof part === "string") {
			texts.push(part);
			continue;
		}
		if (typeof part !== "object" || part === null) continue;
		const rec = part as Record<string, unknown>;
		if (rec.type === "text" && typeof rec.text === "string") {
			const trimmed = rec.text.trim();
			// Skip Pi Roam's internal `<sender ...>` envelope block in user inputs.
			if (trimmed !== "" && !trimmed.startsWith("<sender ")) texts.push(trimmed);
		} else if (rec.type === "toolCall" && typeof rec.name === "string") {
			const args =
				typeof rec.arguments === "object" && rec.arguments !== null
					? (rec.arguments as Record<string, unknown>)
					: undefined;
			const path =
				typeof args?.path === "string" ? args.path : typeof args?.file === "string" ? args.file : undefined;
			const safeName = clip(rec.name, 48);
			toolHints.push(path ? `${safeName}(${clip(path, MAX_TOOL_PATH_CHARS)})` : safeName);
		}
	}
	return { text: texts.join("\n").trim(), toolHints };
}

function summarizeModelMessage(
	msg: Record<string, unknown>,
	entryKind: string,
): { readonly role: string; readonly text: string } | undefined {
	const roleRaw = typeof msg.role === "string" ? msg.role : "";
	if (roleRaw === "toolResult" || roleRaw === "tool") return undefined;
	const { text, toolHints } = extractTextParts(msg.content);
	if (text === "" && toolHints.length === 0) return undefined;
	const role =
		entryKind === "pi.compaction"
			? "Summary"
			: roleRaw === "assistant"
				? "Assistant"
				: roleRaw === "user"
					? "User"
					: "Context";
	const clipped = clip(text, MAX_SNIPPET_CHARS);
	const toolsSuffix =
		toolHints.length > 0 ? ` ${clip(`[tools: ${toolHints.slice(0, 6).join(", ")}]`, MAX_TOOLS_SUFFIX_CHARS)}` : "";
	return { role, text: `${clipped}${toolsSuffix}`.trim() };
}

function summarizeEntry(entry: unknown): { readonly role: string; readonly text: string }[] {
	if (typeof entry !== "object" || entry === null) return [];
	const rec = entry as Record<string, unknown>;
	const kind = typeof rec.kind === "string" ? rec.kind : "";
	if (kind === "pi.tool-result") return [];

	// Pi Roam `ChatEntry` (`pi.sessions.chat`): `{ kind, data: { said } }`
	if (typeof rec.data === "object" && rec.data !== null) {
		const data = rec.data as Record<string, unknown>;
		if (typeof data.said === "string" && data.said.trim() !== "") {
			const clipped =
				data.said.trim().length > MAX_SNIPPET_CHARS
					? `${data.said.trim().slice(0, MAX_SNIPPET_CHARS)}…`
					: data.said.trim();
			return [{ role: "User", text: clipped }];
		}
	}

	// Pi Roam Durable `EntryRecord`: `{ kind, model?: Message[] }`
	if (Array.isArray(rec.model)) {
		const out: { readonly role: string; readonly text: string }[] = [];
		for (const item of rec.model) {
			if (typeof item !== "object" || item === null) continue;
			const summary = summarizeModelMessage(item as Record<string, unknown>, kind);
			if (summary !== undefined) out.push(summary);
		}
		if (out.length > 0) return out;
	}

	// Fallback for generic `{ message }` shapes
	if (typeof rec.message === "object" && rec.message !== null) {
		const summary = summarizeModelMessage(rec.message as Record<string, unknown>, kind);
		return summary === undefined ? [] : [summary];
	}
	return [];
}

/** Builds the formatted context lines from oldest-to-newest entries, keeping the newest within budget. */
export function extractBtwDigestLines(entries: readonly unknown[]): string[] {
	const all: string[] = [];
	for (const entry of entries) {
		for (const item of summarizeEntry(entry)) {
			all.push(`[${item.role}]: ${item.text}`);
		}
	}
	// Keep the most recent turns strictly within `MAX_TOTAL_CHARS` while preserving chronological order.
	const kept: string[] = [];
	let total = 0;
	for (let i = all.length - 1; i >= 0; i--) {
		let line = all[i]!;
		const separator = kept.length > 0 ? 1 : 0;
		if (total + separator + line.length > MAX_TOTAL_CHARS) {
			if (kept.length > 0) break;
			line = clip(line, MAX_TOTAL_CHARS);
		}
		kept.push(line);
		total += separator + line.length;
	}
	return kept.reverse();
}

/** Formats a compact read-only context block for seeding or refreshing a Side chat (BTW) session. */
export function buildBtwPrompt({
	question,
	includeContext,
	sessionName,
	folder,
	entries,
	isRefresh = false,
}: {
	readonly question: string;
	readonly includeContext: boolean;
	readonly sessionName?: string;
	readonly folder?: string;
	readonly entries: readonly unknown[];
	readonly isRefresh?: boolean;
}): string {
	const trimmed = question.trim();
	if (!includeContext) return trimmed;
	const lines = extractBtwDigestLines(entries);
	const meta: string[] = [];
	if (sessionName && sessionName.trim() !== "") meta.push(`Parent session: ${sessionName.trim()}`);
	if (folder && folder.trim() !== "") meta.push(`Working folder: ${folder.trim()}`);
	const header = meta.length > 0 ? `${meta.join("\n")}\n\n` : "";
	if (lines.length === 0 && header === "") return trimmed;
	const intro = isRefresh
		? "Updated snapshot of the user's main session so this side chat has the latest context. Acknowledge briefly and wait for the next question unless one is asked below."
		: "This is a quick side chat (BTW) spun off from the user's main session. Use the main session context below to answer concisely without modifying files unless explicitly asked.";
	return `<btw-side-chat-context>
${intro}
${header}${lines.length > 0 ? `Recent main conversation excerpt:\n${lines.join("\n")}` : ""}
</btw-side-chat-context>${trimmed === "" ? "" : `\n\n${trimmed}`}`;
}

/** Builds an editable cross-model / cross-machine handoff draft from recent transcript entries. */
export function buildHandoffDraft({
	sessionName,
	folder,
	entries,
}: {
	readonly sessionName: string;
	readonly folder?: string;
	readonly entries: readonly unknown[];
}): string {
	const lines = extractBtwDigestLines(entries);
	const header = [
		`Continuing work from session "${sessionName.trim() || "previous session"}"`,
		folder && folder.trim() !== "" ? `Source folder: ${folder.trim()}` : undefined,
	]
		.filter(Boolean)
		.join("\n");
	const excerpt =
		lines.length > 0 ? `\n\nRecent context:\n${lines.join("\n")}` : "\n\n(No prior transcript excerpt found.)";
	return `${header}${excerpt}\n\nNext objective:\nContinue from the state above. Summarize your understanding in 2 lines and proceed.`;
}
