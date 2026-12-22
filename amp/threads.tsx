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

export function AmpThreads({ service }: { readonly service: HeldService }) {
	const { read } = service.plain;
	const threads = useAnswer(service, "threads", (ctx) => read({ path: ["user", "threads"] }, ctx), 10_000);
	const [picked, setPicked] = useState<string>();
	const rows = list(record(threads.value).threads);
	const shown = picked ?? (text(rows[0]?.id) || undefined);
	const thread = rows.find((row) => row.id === shown);
	if (threads.value === undefined) return <ErrorLine text={threads.error} />;
	if (shown === undefined) return <Empty>No Amp threads yet.</Empty>;
	return (
		<div className={ui.split}>
			<Card title="Threads">
				<ErrorLine text={threads.error} />
				<ul className={ui.rows} data-amp-threads="">
					{rows.map((row) => {
						const state = text(record(row.agentState).state);
						return (
							<li key={text(row.id)}>
								<button
									aria-current={row.id === shown}
									className={ui.rowLink}
									onClick={() => setPicked(text(row.id))}
									type="button"
								>
									<span className={ui.rowTitle}>{text(row.title) || "Untitled"}</span>
									<span className={ui.muted}>
										<Badge tone={TONES[state] ?? "rest"}>{state.replaceAll("_", " ") || "unknown"}</Badge>{" "}
										{number(record(row.stats).messageCount)} messages, {ago(text(row.updatedAt))}
									</span>
								</button>
							</li>
						);
					})}
				</ul>
			</Card>
			<Thread
				key={shown}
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
}: {
	readonly service: HeldService;
	readonly thread: string;
	readonly title: string;
	readonly working: boolean;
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
	const messages = useMemo(() => {
		const all = list(record(answer).messages).flatMap(messageOf);
		const last = all.at(-1);
		return working && last?.from === "agent" ? [...all.slice(0, -1), { ...last, live: true }] : all;
	}, [answer, working]);
	return (
		<Card
			aside={<Badge tone={state === "open" ? "good" : "warn"}>{state === "open" ? "following" : state}</Badge>}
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
			/>
		</Card>
	);
}

/** One of Amp's messages as rows; its fields but the id aren't stable, so an unknown block is left out. */
function messageOf(message: unknown, at: number): readonly ChatMessage[] {
	const { messageID, role, content } = record(message);
	const id = text(messageID) || String(at);
	const from = role === "user" ? "you" : "agent";
	if (typeof content === "string") return [{ id, from, text: content }];
	return list(content).flatMap((block, of): readonly ChatMessage[] => {
		const key = `${id}:${of}`;
		if (block.type === "text" && text(block.text) !== "") return [{ id: key, from, text: text(block.text) }];
		if (block.type === "tool_use") return [{ id: key, from: "tool", text: `Ran ${text(block.name)}` }];
		return [];
	});
}
