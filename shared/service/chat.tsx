// A conversation of another service: its messages, the reply being written, a field to answer in.

import { Button, Input } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import { ErrorLine, type Owned, useAction } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useRef, useState } from "react";
import { ui } from "../ui.tsx";
import styles from "./chat.module.css";

export type ChatMessage = {
	readonly id: string;
	readonly from: "you" | "agent" | "tool";
	readonly text: string;
	/** Still being written. */
	readonly live?: boolean;
};

export function Chat({
	of,
	messages,
	send,
	placeholder,
	name,
}: {
	readonly of: Owned;
	readonly messages: readonly ChatMessage[];
	readonly send: (text: string, ctx: Context) => Promise<unknown>;
	readonly placeholder: string;
	readonly name: string;
}) {
	const [text, setText] = useState("");
	const action = useAction(of);
	const end = useRef<HTMLDivElement>(null);
	const size = messages.reduce((sum, message) => sum + message.text.length, messages.length);
	// biome-ignore lint/correctness/useExhaustiveDependencies: new words keep the end in view.
	useLayoutEffect(() => {
		const box = end.current;
		if (box !== null) box.scrollTop = box.scrollHeight;
	}, [size]);
	const submit = async () => {
		const sent = text.trim();
		if (sent === "") return;
		setText("");
		const result = await action.run((ctx) => send(sent, ctx));
		// Refused: the words come back, unless others were typed since.
		if (result.kind === "failed") setText((now) => (now === "" ? sent : now));
	};
	return (
		<div className={styles.chat} data-service-chat={name}>
			<div className={styles.messages} ref={end}>
				{messages.map(({ id, from, text: said, live }) => (
					<div className={styles.message} data-from={from} data-live={live === true ? "" : undefined} key={id}>
						{said}
					</div>
				))}
			</div>
			<form
				className={ui.form}
				onSubmit={(event) => {
					event.preventDefault();
					void submit();
				}}
			>
				<div style={{ flex: 1 }}>
					<Input
						aria-label={placeholder}
						onChange={(event) => setText(event.currentTarget.value)}
						placeholder={placeholder}
						value={text}
					/>
				</div>
				<Button disabled={text.trim() === ""} pending={action.pending} type="submit">
					Send
				</Button>
			</form>
			<ErrorLine text={action.error} />
		</div>
	);
}
