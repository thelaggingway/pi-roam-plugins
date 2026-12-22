// Pure context-digest builder for Side chat (BTW): extracts readable user & assistant snippets from
// Durable's conversation entries without touching the main transcript or dumping raw binary/tool payloads.

const MAX_SNIPPET_CHARS = 450;
const MAX_TOTAL_CHARS = 3_500;

function extractText(raw: unknown): string {
	if (typeof raw === "string") return raw.trim();
	if (Array.isArray(raw)) {
		const parts: string[] = [];
		for (const item of raw) {
			if (typeof item === "string") {
				parts.push(item);
			} else if (typeof item === "object" && item !== null) {
				const rec = item as Record<string, unknown>;
				if (rec.type === "text" && typeof rec.text === "string") parts.push(rec.text);
			}
		}
		return parts.join("\n").trim();
	}
	return "";
}

function summarizeEntry(entry: unknown): { readonly role: string; readonly text: string } | undefined {
	if (typeof entry !== "object" || entry === null) return undefined;
	const rec = entry as Record<string, unknown>;
	const msg =
		typeof rec.message === "object" && rec.message !== null
			? (rec.message as Record<string, unknown>)
			: typeof rec.data === "object" && rec.data !== null
				? (rec.data as Record<string, unknown>)
				: rec;
	const roleRaw = typeof msg.role === "string" ? msg.role : typeof rec.kind === "string" ? rec.kind : "";
	if (roleRaw === "toolResult" || roleRaw === "tool") return undefined;
	const text =
		extractText(msg.content) ||
		(typeof msg.said === "string" ? msg.said.trim() : "") ||
		(typeof msg.text === "string" ? msg.text.trim() : "");
	if (text === "") return undefined;
	const role =
		roleRaw === "assistant"
			? "Assistant"
			: roleRaw === "user" || roleRaw.includes("input") || roleRaw.includes("chat")
				? "User"
				: "Context";
	const clipped = text.length > MAX_SNIPPET_CHARS ? `${text.slice(0, MAX_SNIPPET_CHARS)}…` : text;
	return { role, text: clipped };
}

/** Formats a compact read-only context block for seeding a Side chat (BTW) session's first message. */
export function buildBtwPrompt({
	question,
	includeContext,
	sessionName,
	folder,
	entries,
}: {
	readonly question: string;
	readonly includeContext: boolean;
	readonly sessionName?: string;
	readonly folder?: string;
	readonly entries: readonly unknown[];
}): string {
	const trimmed = question.trim();
	if (!includeContext) return trimmed;
	const lines: string[] = [];
	let total = 0;
	for (const entry of entries) {
		const summary = summarizeEntry(entry);
		if (summary === undefined) continue;
		const line = `[${summary.role}]: ${summary.text}`;
		if (total + line.length > MAX_TOTAL_CHARS) break;
		lines.push(line);
		total += line.length;
	}
	const meta: string[] = [];
	if (sessionName && sessionName.trim() !== "") meta.push(`Parent session: ${sessionName.trim()}`);
	if (folder && folder.trim() !== "") meta.push(`Working folder: ${folder.trim()}`);
	const header = meta.length > 0 ? `${meta.join("\n")}\n\n` : "";
	if (lines.length === 0 && header === "") return trimmed;
	return `<btw-side-chat-context>
This is a quick side chat (BTW) spun off from the user's main session. Answer concisely without modifying files unless explicitly asked.
${header}${lines.length > 0 ? `Recent main conversation excerpt:\n${lines.join("\n")}` : ""}
</btw-side-chat-context>

${trimmed}`;
}
