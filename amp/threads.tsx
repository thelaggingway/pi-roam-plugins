// AmpCode: the threads you made, and one of them followed live: Pi's server asks for its messages and streams changes.

import { ErrorLine } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { list, number, record, text } from "../shared/json.ts";
import { Chat, type ChatMessage } from "../shared/service/chat.tsx";
import { useStream } from "../shared/service/use-stream.ts";
import type { HeldService } from "../shared/service/view.tsx";
import { ago, Badge, Card, Empty, type Tone, ui } from "../shared/ui.tsx";
import { useAnswer } from "../shared/use-answer.ts";

const TONES: Readonly<Record<string, Tone>> = {
	working: "busy",
	awaiting_approval: "warn",
	error: "bad",
	idle: "good",
};

const STATUS_FILTERS = [
	{ id: "all", label: "All" },
	{ id: "working", label: "Working" },
	{ id: "error", label: "Error" },
	{ id: "idle", label: "Idle" },
] as const;

export function AmpThreads({ service }: { readonly service: HeldService }) {
	const { read } = service.plain;
	const threads = useAnswer(service, "threads", (ctx) => read({ path: ["user", "threads"] }, ctx), 10_000);
	const [picked, setPicked] = useState<string>();
	const [mobileView, setMobileView] = useState<"list" | "detail">("list");
	const [query, setQuery] = useState("");
	const [statusFilter, setStatusFilter] = useState<(typeof STATUS_FILTERS)[number]["id"]>("all");
	const rows = list(record(threads.value).threads);
	const needle = query.trim().toLowerCase();
	const filtered = useMemo(
		() =>
			rows.filter((row) => {
				const state = text(record(row.agentState).state);
				if (statusFilter !== "all" && state !== statusFilter) return false;
				if (needle && !(text(row.title) || "Untitled").toLowerCase().includes(needle)) return false;
				return true;
			}),
		[rows, statusFilter, needle],
	);
	const shown =
		(picked && rows.some((row) => row.id === picked) ? picked : undefined) ??
		(text(filtered[0]?.id) || text(rows[0]?.id) || undefined);
	const thread = rows.find((row) => row.id === shown);
	if (threads.value === undefined) return <ErrorLine text={threads.error} />;
	if (shown === undefined) return <Empty>No Amp threads yet.</Empty>;
	return (
		<div className={ui.split} data-mobile-view={mobileView}>
			<Card
				aside={
					<span className={ui.muted}>
						{filtered.length}/{rows.length}
					</span>
				}
				title="Threads"
			>
				<ErrorLine text={threads.error} />
				<input
					aria-label="Filter Amp threads"
					className={ui.filterInput}
					onChange={(e) => setQuery(e.currentTarget.value)}
					placeholder="Search threads…"
					type="search"
					value={query}
				/>
				<div className={ui.filterPills}>
					{STATUS_FILTERS.map((f) => (
						<button
							aria-pressed={statusFilter === f.id}
							className={ui.filterPill}
							key={f.id}
							onClick={() => setStatusFilter(f.id)}
							type="button"
						>
							{f.label}
						</button>
					))}
				</div>
				<div className={ui.sidebarScroll}>
					{filtered.length === 0 ? (
						<Empty>No matching threads.</Empty>
					) : (
						<ul className={ui.rows} data-amp-threads="">
							{filtered.map((row) => {
								const state = text(record(row.agentState).state);
								return (
									<li key={text(row.id)}>
										<button
											aria-current={row.id === shown}
											className={ui.rowLink}
											onClick={() => {
												setPicked(text(row.id));
												setMobileView("detail");
											}}
											type="button"
										>
											<span className={ui.rowTitle}>{text(row.title) || "Untitled"}</span>
											<span className={ui.muted}>
												<Badge tone={TONES[state] ?? "rest"}>
													{state.replaceAll("_", " ") || "unknown"}
												</Badge>{" "}
												{number(record(row.stats).messageCount)} messages, {ago(text(row.updatedAt))}
											</span>
										</button>
									</li>
								);
							})}
						</ul>
					)}
				</div>
			</Card>
			<Thread
				key={shown}
				onBack={() => setMobileView("list")}
				service={service}
				thread={shown}
				title={text(thread?.title) || "Thread"}
				working={record(thread?.agentState).state === "working"}
			/>
		</div>
	);
}

const EVENTS = ["changed", "refused"] as const;

function Thread({
	service,
	thread,
	title,
	working,
	onBack,
}: {
	readonly service: HeldService;
	readonly thread: string;
	readonly title: string;
	readonly working: boolean;
	readonly onBack?: () => void;
}) {
	const { stream, write } = service.plain;
	const [answer, setAnswer] = useState<unknown>();
	const [refused, setRefused] = useState<string>();
	const { state, error } = useStream(
		service,
		thread,
		(ctx) => stream({ path: ["threads", thread, "messages"] }, ctx),
		EVENTS,
		(event, data) => {
			if (event === "changed") {
				setAnswer(data);
				setRefused(undefined);
			} else setRefused(`Amp answered ${number(record(data).status)}.`);
		},
	);
	const { messages, suggestions } = useMemo(() => {
		const raw = list(record(answer).messages);
		let latestSuggestions: readonly string[] = [];
		const all = raw.flatMap((msg, idx) => {
			const parsed = messageOf(msg, idx);
			if (parsed.suggestions.length > 0) latestSuggestions = parsed.suggestions;
			return parsed.rows;
		});
		const last = all.at(-1);
		const rows = working && last?.from === "agent" ? [...all.slice(0, -1), { ...last, live: true }] : all;
		return { messages: rows, suggestions: working ? [] : latestSuggestions };
	}, [answer, working]);
	return (
		<Card
			aside={
				<span className={ui.actions}>
					{onBack ? (
						<button className={ui.mobileBack} onClick={onBack} type="button">
							← Threads
						</button>
					) : null}
					<Badge tone={state === "open" ? "good" : "warn"}>{state === "open" ? "following" : state}</Badge>
				</span>
			}
			name="amp-thread"
			title={title}
		>
			<ErrorLine text={refused ?? error} />
			<Chat
				messages={messages}
				name="amp"
				of={service}
				placeholder="Follow up"
				send={(said, ctx) => write({ path: ["threads", thread, "messages"], body: { message: said } }, ctx)}
				suggestions={suggestions}
			/>
		</Card>
	);
}

const SUGGESTED_REPLIES_RE = /<suggested-replies>([\s\S]*?)<\/suggested-replies>/gi;

function extractSuggestedReplies(raw: string): { readonly clean: string; readonly suggestions: readonly string[] } {
	const suggestions: string[] = [];
	const clean = raw
		.replace(SUGGESTED_REPLIES_RE, (_match, inner: string) => {
			const lines = inner
				.split(/\r?\n/)
				.map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
				.filter(Boolean);
			for (const line of lines) {
				const stripped = line
					.replace(/\*\*/g, "")
					.replace(/^\*+|\*+$/g, "")
					.trim();
				if (stripped) suggestions.push(stripped);
			}
			return "";
		})
		.trim();
	return { clean, suggestions: [...new Set(suggestions)].slice(0, 6) };
}

/** One of Amp's messages as rows; its fields but the id aren't stable, so an unknown block is left out. */
function messageOf(
	message: unknown,
	at: number,
): { readonly rows: readonly ChatMessage[]; readonly suggestions: readonly string[] } {
	const { messageID, role, content } = record(message);
	const id = text(messageID) || String(at);
	const from = role === "user" ? "you" : "agent";
	if (typeof content === "string") {
		if (from === "agent") {
			const { clean, suggestions } = extractSuggestedReplies(content);
			return { rows: clean ? [{ id, from, text: clean }] : [], suggestions };
		}
		return { rows: [{ id, from, text: content }], suggestions: [] };
	}
	const suggestions: string[] = [];
	const rows = list(content).flatMap((block, of): readonly ChatMessage[] => {
		const key = `${id}:${of}`;
		if (block.type === "text" && text(block.text) !== "") {
			if (from === "agent") {
				const parsed = extractSuggestedReplies(text(block.text));
				suggestions.push(...parsed.suggestions);
				return parsed.clean ? [{ id: key, from, text: parsed.clean }] : [];
			}
			return [{ id: key, from, text: text(block.text) }];
		}
		if (block.type === "tool_use") return [{ id: key, from: "tool", text: `Ran ${text(block.name)}` }];
		return [];
	});
	return { rows, suggestions };
}
