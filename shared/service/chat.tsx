// A conversation of another service: Markdown-rendered replies, grouped tool pills, multiline composer, and copy.

import { imageLinks, Markdown } from "@earendil-works/elanor-markdown/react";
import { Button } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import { ErrorLine, type Owned, useAction } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import styles from "./chat.module.css";

export type ChatMessage = {
	readonly id: string;
	readonly from: "you" | "agent" | "tool";
	readonly text: string;
	/** Still being written. */
	readonly live?: boolean;
};

type GroupedEntry =
	| { readonly kind: "message"; readonly msg: ChatMessage }
	| { readonly kind: "tools"; readonly id: string; readonly items: readonly ChatMessage[] };

function groupMessages(messages: readonly ChatMessage[]): GroupedEntry[] {
	const out: GroupedEntry[] = [];
	for (const msg of messages) {
		if (msg.from === "tool") {
			const prev = out.at(-1);
			if (prev?.kind === "tools") {
				out[out.length - 1] = { ...prev, items: [...prev.items, msg] };
			} else {
				out.push({ kind: "tools", id: msg.id, items: [msg] });
			}
		} else {
			out.push({ kind: "message", msg });
		}
	}
	return out;
}

function CopyTextButton({ value }: { readonly value: string }) {
	const [copied, setCopied] = useState(false);
	return (
		<button
			className={styles.copyBtn}
			onClick={() => {
				void navigator.clipboard
					?.writeText(value)
					.then(() => {
						setCopied(true);
						setTimeout(() => setCopied(false), 1800);
					})
					.catch(() => {});
			}}
			type="button"
		>
			{copied ? "Copied" : "Copy"}
		</button>
	);
}

function ToolGroup({ items }: { readonly items: readonly ChatMessage[] }) {
	const [open, setOpen] = useState(false);
	const counts = new Map<string, number>();
	for (const item of items) {
		const label = item.text.replace(/^Ran\s+/i, "").trim() || item.text;
		counts.set(label, (counts.get(label) ?? 0) + 1);
	}
	const summary = [...counts.entries()]
		.map(([label, count]) => (count > 1 ? `${label} ×${count}` : label))
		.join(" · ");

	if (items.length === 1) {
		return (
			<div className={styles.toolRow} data-from="tool">
				<span className={styles.toolPill}>{summary}</span>
			</div>
		);
	}
	return (
		<div className={styles.toolGroup} data-from="tool">
			<button
				aria-expanded={open}
				className={styles.toolToggle}
				onClick={() => setOpen((was) => !was)}
				type="button"
			>
				<span className={styles.toolCount}>{items.length} tools</span>
				<span className={styles.toolSummary}>{summary}</span>
				<span aria-hidden="true">{open ? "▾" : "▸"}</span>
			</button>
			{open ? (
				<ul className={styles.toolList}>
					{items.map((item) => (
						<li key={item.id}>{item.text}</li>
					))}
				</ul>
			) : null}
		</div>
	);
}

export function Chat({
	of,
	messages,
	send,
	placeholder,
	name,
	suggestions,
}: {
	readonly of: Owned;
	readonly messages: readonly ChatMessage[];
	readonly send: (text: string, ctx: Context) => Promise<unknown>;
	readonly placeholder: string;
	readonly name: string;
	readonly suggestions?: readonly string[];
}) {
	const [text, setText] = useState("");
	const action = useAction(of);
	const end = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLTextAreaElement>(null);
	const grouped = useMemo(() => groupMessages(messages), [messages]);
	const size = messages.reduce((sum, message) => sum + message.text.length, messages.length);
	// biome-ignore lint/correctness/useExhaustiveDependencies: new words keep the end in view.
	useLayoutEffect(() => {
		const box = end.current;
		if (box !== null) box.scrollTop = box.scrollHeight;
	}, [size]);
	const submit = async () => {
		const sent = text.trim();
		if (sent === "" || action.pending) return;
		setText("");
		const result = await action.run((ctx) => send(sent, ctx));
		// Refused: the words come back, unless others were typed since.
		if (result.kind === "failed") setText((now) => (now === "" ? sent : now));
	};
	return (
		<div className={styles.chat} data-service-chat={name}>
			<div className={styles.messages} ref={end}>
				{grouped.length === 0 ? <p className={styles.empty}>No messages yet.</p> : null}
				{grouped.map((entry) =>
					entry.kind === "tools" ? (
						<ToolGroup items={entry.items} key={entry.id} />
					) : entry.msg.from === "agent" ? (
						<div
							className={styles.message}
							data-from="agent"
							data-live={entry.msg.live === true ? "" : undefined}
							key={entry.msg.id}
						>
							<div className={styles.markdown}>
								<Markdown
									breaks
									components={imageLinks}
									text={entry.msg.text}
									writing={entry.msg.live === true}
								/>
							</div>
							{entry.msg.live ? null : (
								<div className={styles.msgFoot}>
									<CopyTextButton value={entry.msg.text} />
								</div>
							)}
						</div>
					) : (
						<div className={styles.message} data-from="you" key={entry.msg.id}>
							{entry.msg.text}
						</div>
					),
				)}
			</div>
			{suggestions && suggestions.length > 0 ? (
				<div className={styles.suggestions} data-service-suggestions={name}>
					{suggestions.map((item) => (
						<button
							className={styles.suggestionChip}
							key={item}
							onClick={() => {
								setText(item);
								inputRef.current?.focus();
							}}
							type="button"
						>
							{item}
						</button>
					))}
				</div>
			) : null}
			<form
				className={styles.composer}
				onSubmit={(event) => {
					event.preventDefault();
					void submit();
				}}
			>
				<textarea
					aria-label={placeholder}
					className={styles.textarea}
					onChange={(event) => setText(event.currentTarget.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
							event.preventDefault();
							void submit();
						}
					}}
					placeholder={`${placeholder} (Enter to send, Shift+Enter for newline)`}
					ref={inputRef}
					rows={2}
					value={text}
				/>
				<Button disabled={text.trim() === ""} pending={action.pending} type="submit">
					Send
				</Button>
			</form>
			<ErrorLine text={action.error} />
		</div>
	);
}
