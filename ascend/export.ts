// Pure read-only Markdown & self-contained HTML transcript exporter for both Pi and ACP sessions.

import type { AcpTranscriptItem } from "../acp/contract.ts";

export type ExportMessage = {
	readonly role: "user" | "assistant" | "system";
	readonly text: string;
	readonly thought?: string;
	readonly tools?: readonly { readonly name: string; readonly detail?: string }[];
	readonly at?: number;
	readonly meta?: string;
};

function escapeHtml(raw: string): string {
	return raw.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export function extractPiExportMessages(entries: readonly unknown[]): ExportMessage[] {
	const out: ExportMessage[] = [];
	for (const entry of entries) {
		if (typeof entry !== "object" || entry === null) continue;
		const rec = entry as Record<string, unknown>;
		const kind = typeof rec.kind === "string" ? rec.kind : "";
		if (kind === "pi.tool-result") continue;

		if (typeof rec.data === "object" && rec.data !== null) {
			const data = rec.data as Record<string, unknown>;
			if (typeof data.said === "string" && data.said.trim() !== "") {
				out.push({ role: "user", text: data.said.trim() });
				continue;
			}
		}

		const models = Array.isArray(rec.model) ? rec.model : rec.message ? [rec.message] : [];
		for (const item of models) {
			if (typeof item !== "object" || item === null) continue;
			const msg = item as Record<string, unknown>;
			const roleRaw = typeof msg.role === "string" ? msg.role : "";
			if (roleRaw === "toolResult" || roleRaw === "tool") continue;
			const role: ExportMessage["role"] =
				roleRaw === "assistant" ? "assistant" : roleRaw === "user" ? "user" : "system";
			const texts: string[] = [];
			const thoughts: string[] = [];
			const tools: { readonly name: string; readonly detail?: string }[] = [];
			const content = msg.content;
			if (typeof content === "string") {
				texts.push(content.trim());
			} else if (Array.isArray(content)) {
				for (const part of content) {
					if (typeof part === "string") texts.push(part);
					else if (typeof part === "object" && part !== null) {
						const p = part as Record<string, unknown>;
						if (p.type === "text" && typeof p.text === "string") {
							const t = p.text.trim();
							if (t !== "" && !t.startsWith("<sender ")) texts.push(t);
						} else if (p.type === "thinking" && typeof p.thinking === "string" && p.thinking.trim() !== "") {
							thoughts.push(p.thinking.trim());
						} else if (p.type === "toolCall" && typeof p.name === "string") {
							const detail =
								p.arguments !== undefined ? JSON.stringify(p.arguments, null, 2).slice(0, 1200) : undefined;
							tools.push({ name: p.name, ...(detail ? { detail } : {}) });
						}
					}
				}
			}
			const text = texts.join("\n\n").trim();
			const thought = thoughts.join("\n\n").trim();
			if (text === "" && thought === "" && tools.length === 0) continue;
			out.push({
				role,
				text,
				...(thought !== "" ? { thought } : {}),
				...(tools.length > 0 ? { tools } : {}),
				...(typeof msg.timestamp === "number" ? { at: msg.timestamp } : {}),
			});
		}
	}
	return out;
}

export function extractAcpExportMessages(items: readonly AcpTranscriptItem[]): ExportMessage[] {
	return items.map((item) => {
		const metaParts: string[] = [];
		if (item.ttftMs !== undefined && item.ttftMs >= 0) {
			metaParts.push(
				item.ttftMs < 1000 ? `${Math.round(item.ttftMs)}ms TTFT` : `${(item.ttftMs / 1000).toFixed(1)}s TTFT`,
			);
		}
		if (item.tokensPerSecond !== undefined && item.tokensPerSecond > 0) {
			metaParts.push(`${item.tokensPerSecond.toFixed(1)} tok/s`);
		}
		return {
			role: item.role,
			text: item.text,
			...(item.thought ? { thought: item.thought } : {}),
			...(item.tools.length > 0
				? {
						tools: item.tools.map((t) => ({
							name: `${t.title} (${t.status})`,
							...(t.input || t.output ? { detail: [t.input, t.output].filter(Boolean).join("\n---\n") } : {}),
						})),
					}
				: {}),
			at: item.updatedAt || item.createdAt,
			...(metaParts.length > 0 ? { meta: metaParts.join(" · ") } : {}),
		};
	});
}

export function formatTranscriptMarkdown(title: string, messages: readonly ExportMessage[]): string {
	const lines: string[] = [`# ${title}`, "", `_Exported ${new Date().toISOString()}_`, ""];
	for (const msg of messages) {
		const who = msg.role === "user" ? "User" : msg.role === "assistant" ? "Assistant" : "System";
		const stamp = msg.at && msg.at > 0 ? ` · ${new Date(msg.at).toISOString()}` : "";
		const meta = msg.meta ? ` · ${msg.meta}` : "";
		lines.push(`## ${who}${stamp}${meta}`, "");
		if (msg.thought) {
			lines.push("<details><summary>Thinking</summary>", "", msg.thought, "", "</details>", "");
		}
		if (msg.tools && msg.tools.length > 0) {
			for (const tool of msg.tools) {
				lines.push(`- **Tool:** \`${tool.name}\``);
				if (tool.detail) {
					lines.push("", "```", tool.detail, "```");
				}
			}
			lines.push("");
		}
		if (msg.text) lines.push(msg.text, "");
	}
	return `${lines.join("\n").trim()}\n`;
}

export function formatTranscriptHtml(title: string, messages: readonly ExportMessage[]): string {
	const blocks = messages.map((msg) => {
		const who = msg.role === "user" ? "User" : msg.role === "assistant" ? "Assistant" : "System";
		const stamp = msg.at && msg.at > 0 ? ` · ${escapeHtml(new Date(msg.at).toLocaleString())}` : "";
		const meta = msg.meta ? ` · ${escapeHtml(msg.meta)}` : "";
		const thought = msg.thought
			? `<details class="thought"><summary>Thinking</summary><pre>${escapeHtml(msg.thought)}</pre></details>`
			: "";
		const tools =
			msg.tools && msg.tools.length > 0
				? msg.tools
						.map(
							(t) =>
								`<details class="tool"><summary>${escapeHtml(t.name)}</summary>${t.detail ? `<pre>${escapeHtml(t.detail)}</pre>` : ""}</details>`,
						)
						.join("")
				: "";
		const body = msg.text ? `<div class="body">${escapeHtml(msg.text)}</div>` : "";
		return `<section class="turn ${msg.role}"><header><strong>${who}</strong><span>${stamp}${meta}</span></header>${thought}${tools}${body}</section>`;
	});
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
body{font-family:system-ui,-apple-system,sans-serif;max-width:860px;margin:32px auto;padding:0 18px;color:#0f172a;background:#f8fafc;line-height:1.55}
h1{font-size:1.5rem;margin-bottom:4px}
.sub{color:#64748b;font-size:.85rem;margin-bottom:24px}
.turn{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:14px 16px;margin-bottom:14px}
.turn.user{background:#eff6ff;border-color:#bfdbfe}
.turn header{display:flex;gap:8px;align-items:baseline;margin-bottom:8px;font-size:.85rem;color:#475569}
.body{white-space:pre-wrap;word-break:break-word}
details{margin:8px 0;padding:8px 10px;border-radius:8px;background:#f1f5f9;font-size:.85rem}
pre{margin:6px 0 0;white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.8rem}
</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
<div class="sub">Exported ${escapeHtml(new Date().toISOString())}</div>
${blocks.join("\n")}
</body>
</html>
`;
}

export function triggerDownload(filename: string, content: string, mime: string): void {
	const blob = new Blob([content], { type: mime });
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function safeFilename(title: string, ext: "md" | "html"): string {
	const slug = title
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "")
		.slice(0, 60);
	return `${slug || "session"}.${ext}`;
}
