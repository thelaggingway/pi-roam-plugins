// Compact activity grouping for one assistant turn: collapsible thinking plus tool cards.
// A single tool stays its own closed row; several tools fold into one closed group row that
// shows count, tool types, timing, current activity and failed count while keeping every
// streamed detail in the DOM for expansion.

import styles from "./activity.module.css";
import type { AcpToolCallItem, AcpTranscriptItem } from "./contract.ts";

const FAILED_STATUSES = new Set(["failed", "error"]);
const ACTIVE_STATUSES = new Set(["pending", "in_progress", "running"]);

function previewLine(text: string): string {
	return text.trim().split("\n", 1)[0]?.slice(0, 150) ?? "";
}

function formatDuration(ms: number): string {
	if (!Number.isFinite(ms) || ms < 0) return "0ms";
	if (ms < 1000) return `${Math.round(ms)}ms`;
	if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
	const minutes = Math.floor(ms / 60_000);
	const seconds = Math.round((ms % 60_000) / 1000);
	return `${minutes}m ${seconds}s`;
}

function activityTiming(item: AcpTranscriptItem): string | undefined {
	if (item.durationMs !== undefined && item.durationMs >= 0) return formatDuration(item.durationMs);
	if (item.status === "streaming" && item.updatedAt > item.createdAt) {
		return formatDuration(item.updatedAt - item.createdAt);
	}
	return undefined;
}

function isFailed(tool: AcpToolCallItem): boolean {
	return FAILED_STATUSES.has(tool.status);
}

function isActive(tool: AcpToolCallItem): boolean {
	return ACTIVE_STATUSES.has(tool.status);
}

function toolKind(tool: AcpToolCallItem): string {
	return tool.kind.trim() || "tool";
}

function typeSummary(tools: readonly AcpToolCallItem[]): string {
	const counts = new Map<string, number>();
	for (const tool of tools) {
		const kind = toolKind(tool);
		counts.set(kind, (counts.get(kind) ?? 0) + 1);
	}
	return [...counts.entries()].map(([kind, count]) => (count > 1 ? `${count} ${kind}` : kind)).join(", ");
}

function currentActivity(item: AcpTranscriptItem, tools: readonly AcpToolCallItem[]): string | undefined {
	if (item.status !== "streaming") return undefined;
	const active = [...tools].reverse().find(isActive);
	if (active) return `${active.title || toolKind(active)} · ${active.status}`;
	if (item.text) return tools.length > 0 ? "Responding" : "Writing";
	if (item.thought) return "Thinking";
	return "Working";
}

function ToolCard({ tool }: { readonly tool: AcpToolCallItem }) {
	return (
		<details className={styles.toolCard} data-acp-tool-card={tool.id}>
			<summary>
				<span className={styles.preview}>{tool.title || "Tool"}</span>
				<span className={styles.badge} data-acp-tool-status={tool.status}>
					{tool.status}
				</span>
			</summary>
			{tool.input ? <pre className={styles.diffBlock}>{tool.input}</pre> : null}
			{tool.output ? <pre className={styles.diffBlock}>{tool.output}</pre> : null}
			{tool.diffs.map((diff) => (
				<div data-acp-tool-diff={diff.path} key={diff.path}>
					<div className={styles.mono}>{diff.path}</div>
					<pre className={styles.diffBlock}>
						{diff.oldText !== undefined ? (
							<span className={styles.diffDel}>
								{diff.oldText
									.split("\n")
									.map((l) => `- ${l}`)
									.join("\n")}
								{"\n"}
							</span>
						) : null}
						<span className={styles.diffAdd}>
							{diff.newText
								.split("\n")
								.map((l) => `+ ${l}`)
								.join("\n")}
						</span>
					</pre>
				</div>
			))}
		</details>
	);
}

/** Thought and tool activity for one assistant transcript item. */
export function Activity({ item }: { readonly item: AcpTranscriptItem }) {
	const tools = item.tools;
	const timing = activityTiming(item);
	const current = currentActivity(item, tools);
	const failedCount = tools.filter(isFailed).length;
	return (
		<>
			{item.thought ? (
				<details className={styles.thoughtBox} data-acp-thought="">
					<summary className={styles.preview}>Thinking · {previewLine(item.thought)}</summary>
					<div className={styles.thoughtContent}>{item.thought}</div>
				</details>
			) : null}

			{tools.length === 1 ? <ToolCard tool={tools[0]} /> : null}

			{tools.length > 1 ? (
				<details className={styles.toolGroup} data-acp-activity-group="" data-acp-activity-count={tools.length}>
					<summary className={styles.groupSummary} data-acp-activity-summary="">
						<span className={styles.groupLabel} data-acp-activity-types="">
							{tools.length} tools · {typeSummary(tools)}
						</span>
						{timing ? (
							<span className={styles.groupMeta} data-acp-activity-timing="">
								{timing}
							</span>
						) : null}
						{current ? (
							<span className={styles.groupMeta} data-acp-activity-current="">
								{current}
							</span>
						) : null}
						{failedCount > 0 ? (
							<span className={styles.failedBadge} data-acp-activity-failed={failedCount}>
								{failedCount} failed
							</span>
						) : null}
					</summary>
					<div className={styles.toolGroupBody}>
						{tools.map((tool) => (
							<ToolCard key={tool.id} tool={tool} />
						))}
					</div>
				</details>
			) : null}
		</>
	);
}
