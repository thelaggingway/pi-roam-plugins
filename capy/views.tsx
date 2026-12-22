// Capy: folders with their threads, what waits on you, a captain's conversation live, and the month's usage.

import { ErrorLine } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { type Json, list, number, record, text } from "../shared/json.ts";
import { Chat, type ChatMessage } from "../shared/service/chat.tsx";
import { useStream } from "../shared/service/use-stream.ts";
import type { HeldService } from "../shared/service/view.tsx";
import { ago, Badge, Card, Empty, Tiles, type Tone, ui, usd } from "../shared/ui.tsx";
import { useAnswer } from "../shared/use-answer.ts";

const TONES: Readonly<Record<string, Tone>> = { working: "busy", waiting: "warn", failed: "bad", idle: "good" };

function useCapy(service: HeldService, path: readonly string[] | undefined, everyMs?: number) {
	const { read } = service.plain;
	return useAnswer(service, path?.join("/"), (ctx) => read({ path: [...(path ?? [])] }, ctx), everyMs);
}

function Threads({ threads }: { readonly threads: readonly Json[] }) {
	if (threads.length === 0) return <Empty>No threads here.</Empty>;
	return (
		<div className={ui.tableWrap}>
			<table className={ui.table} data-capy-threads="">
				<thead>
					<tr>
						<th>Thread</th>
						<th>Status</th>
						<th>Last activity</th>
						<th data-number="">Credits</th>
					</tr>
				</thead>
				<tbody>
					{threads.map((thread) => (
						<tr key={text(thread.id)}>
							<td>{text(thread.title) || "Untitled"}</td>
							<td>
								<Badge tone={TONES[text(thread.status)] ?? "rest"}>{text(thread.status)}</Badge>
							</td>
							<td className={ui.muted}>{ago(text(thread.lastActivityAt) || text(thread.updatedAt))}</td>
							<td data-number="">{number(record(thread.usage).totalCredits).toFixed(1)}</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

export function CapyFolders({ service }: { readonly service: HeldService }) {
	const folders = useCapy(service, ["folders"]);
	const [picked, setPicked] = useState<string>();
	const rows = list(record(folders.value).items);
	const folder = picked ?? (text(rows[0]?.id) || undefined);
	const threads = useCapy(service, folder === undefined ? undefined : ["folders", folder, "threads"], 20_000);
	return (
		<div className={ui.split}>
			<Card title="Folders">
				<ErrorLine text={folders.error} />
				<ul className={ui.rows}>
					{rows.map((row) => (
						<li key={text(row.id)}>
							<button
								aria-current={text(row.id) === folder}
								className={ui.rowLink}
								onClick={() => setPicked(text(row.id))}
								type="button"
							>
								<span className={ui.rowTitle}>
									{text(row.name) || (row.kind === "pinned" ? "Pinned" : "Folder")}
								</span>
								<span className={ui.muted}>{text(row.visibility)}</span>
							</button>
						</li>
					))}
				</ul>
			</Card>
			<Card title="Threads">
				<ErrorLine text={threads.error} />
				{threads.value === undefined ? null : <Threads threads={list(record(threads.value).items)} />}
			</Card>
		</div>
	);
}

export function CapyNeedsYou({ service }: { readonly service: HeldService }) {
	const threads = useCapy(service, ["threads"], 15_000);
	if (threads.value === undefined) return <ErrorLine text={threads.error} />;
	const waiting = list(record(threads.value).items).filter((thread) => thread.needsYou === true);
	return (
		<>
			<ErrorLine text={threads.error} />
			{waiting.length === 0 ? <Empty>Nothing waits on you.</Empty> : null}
			{waiting.map((thread) => (
				<div className={ui.banner} data-capy-ask="" key={text(thread.id)}>
					<span>
						<strong>{text(thread.title)}</strong>
						<br />
						{text(record(thread.ask).text) || "It asks for you in Capy."}
					</span>
					<span className={ui.muted}>
						{text(record(thread.ask).kind)}, {ago(text(thread.lastActivityAt))}
					</span>
				</div>
			))}
		</>
	);
}

export function CapyCaptain({ service }: { readonly service: HeldService }) {
	const captains = useCapy(service, ["captains"]);
	const [picked, setPicked] = useState<string>();
	const rows = list(record(captains.value).items);
	const captain = picked ?? (text(rows[0]?.id) || undefined);
	if (captains.value === undefined) return <ErrorLine text={captains.error} />;
	if (captain === undefined) return <Empty>No captain yet. Make one in Capy.</Empty>;
	return (
		<div className={ui.split}>
			<Card title="Captains">
				<ul className={ui.rows}>
					{rows.map((row) => (
						<li key={text(row.id)}>
							<button
								aria-current={text(row.id) === captain}
								className={ui.rowLink}
								onClick={() => setPicked(text(row.id))}
								type="button"
							>
								<span className={ui.rowTitle}>{text(row.name) || text(row.title)}</span>
								<span className={ui.muted}>
									{number(row.crewCount)} in the crew, {text(row.status)}
								</span>
							</button>
						</li>
					))}
				</ul>
			</Card>
			<Conversation key={captain} service={service} thread={captain} />
		</div>
	);
}

const EVENTS = ["status", "transcript", "assistant", "tool_call", "run", "error", "done"] as const;

function Conversation({ service, thread }: { readonly service: HeldService; readonly thread: string }) {
	const { read, stream, write } = service.plain;
	const before = useAnswer(service, `threads/${thread}/messages`, async (ctx) => {
		const items: Json[] = [];
		const seen = new Set<string>();
		let cursor = "";
		for (let page = 0; page < 25; page++) {
			const query: Record<string, string> = cursor === "" ? { limit: "200" } : { limit: "200", after: cursor };
			const res = record(await read({ path: ["threads", thread, "messages"], query }, ctx));
			items.push(...list(res.items));
			const next = text(res.cursor);
			if (next === "" || seen.has(next)) break;
			seen.add(next);
			cursor = next;
		}
		return { items };
	});
	const [committed, setCommitted] = useState<readonly Json[]>([]);
	/** The reply's words and tool calls so far, by call: a preview until the transcript has them. */
	const [live, setLive] = useState<ReadonlyMap<string, ChatMessage>>(new Map());
	const [status, setStatus] = useState("");
	const { state, error } = useStream(
		service,
		thread,
		(ctx) => stream({ path: ["threads", thread, "stream"] }, ctx),
		EVENTS,
		(event, data) => {
			const said = record(data);
			const call = text(said.callId);
			if (event === "status") setStatus(text(said.status));
			else if (event === "transcript") {
				setCommitted((now) => [...now, said]);
				setLive((now) => without(now, call || text(said.id)));
			} else if (event === "assistant")
				setLive((now) =>
					new Map(now).set(call, {
						id: call,
						from: "agent",
						text: (now.get(call)?.text ?? "") + text(said.text),
						live: true,
					}),
				);
			else if (event === "tool_call")
				setLive((now) =>
					new Map(now).set(call, { id: call, from: "tool", text: text(said.text) || text(said.name) }),
				);
			else if (event === "run" && said.phase === "end") setLive(new Map());
		},
	);
	const messages = useMemo(() => {
		// The stream replays what the first read had: one message per id, as it was said last.
		const all = new Map<string, ChatMessage>();
		for (const one of [...list(record(before.value).items), ...committed])
			all.set(text(one.id), {
				id: text(one.id),
				from: one.source === "user" ? "you" : one.source === "tool" ? "tool" : "agent",
				text: text(one.text),
			});
		return [...all.values(), ...live.values()];
	}, [before.value, committed, live]);
	return (
		<Card
			aside={
				<Badge tone={state === "open" ? (status === "working" ? "busy" : "good") : "warn"}>
					{state === "open" ? `live, ${status || "connected"}` : state}
				</Badge>
			}
			name="captain"
			title="Conversation"
		>
			<ErrorLine text={before.error ?? error} />
			<Chat
				messages={messages}
				name="capy"
				of={service}
				placeholder="Message the captain"
				send={(said, ctx) => write({ path: ["threads", thread, "message"], body: { text: said } }, ctx)}
			/>
		</Card>
	);
}

function without<V>(from: ReadonlyMap<string, V>, key: string): ReadonlyMap<string, V> {
	const next = new Map(from);
	next.delete(key);
	return next;
}

export function CapyUsage({ service }: { readonly service: HeldService }) {
	const usage = useCapy(service, ["usage"]);
	const balance = useCapy(service, ["usage", "balance"]);
	const { totals, tokens, models } = record(usage.value);
	const left = record(balance.value);
	const rows = list(models);
	const most = Math.max(...rows.map((row) => number(row.dollars)), 0);
	const count = (value: unknown) => new Intl.NumberFormat("en-US", { notation: "compact" }).format(number(value));
	return (
		<>
			<ErrorLine text={usage.error ?? balance.error} />
			{usage.value === undefined ? null : (
				<>
					<Tiles
						tiles={[
							["Spent", usd(number(record(totals).totalDollars)), "in this window"],
							["Models", usd(number(record(totals).llmDollars))],
							["Machines", usd(number(record(totals).vmDollars))],
							[
								"Left",
								left.unlimited === true ? "Unlimited" : usd(number(left.remainingDollars)),
								`of ${usd(number(left.grantedDollars))}`,
							],
						]}
					/>
					<div className={ui.grid}>
						<Card title="By model">
							{rows.map((row) => (
								<div key={text(row.model)}>
									<div className={ui.cardHead}>
										<span>{text(row.label) || text(row.model)}</span>
										<strong>{usd(number(row.dollars))}</strong>
									</div>
									<span className={ui.barTrack}>
										<span style={{ inlineSize: `${most === 0 ? 0 : (number(row.dollars) / most) * 100}%` }} />
									</span>
								</div>
							))}
						</Card>
						<Card title="Tokens">
							<Tiles
								tiles={[
									["Input", count(record(tokens).inputTokens)],
									["Output", count(record(tokens).outputTokens)],
									["Cache read", count(record(tokens).cacheReadTokens)],
									["Cache write", count(record(tokens).cacheWriteTokens)],
								]}
							/>
						</Card>
					</div>
				</>
			)}
		</>
	);
}
