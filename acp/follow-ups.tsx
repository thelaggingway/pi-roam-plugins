import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import type { AcpSessionState } from "./contract.ts";
import {
	type AcpQueueDraft,
	acpQueueReducer,
	canEnqueue,
	emptyQueue,
	lastAssistantTurn,
	nextQueuedItem,
	queueBlockReason,
	queueDraft,
	queueView,
	restoreQueue,
} from "./queue.ts";
import styles from "./web.module.css";

// Keep drafts in this page only. No file bytes, prompts or queue items in browser storage.
const drafts = new Map<string, { text: string; queue: AcpQueueDraft; timer: ReturnType<typeof setTimeout> }>();
function remember(key: string, text: string, queue: AcpQueueDraft) {
	clearTimeout(drafts.get(key)?.timer);
	drafts.delete(key);
	if (!text && !queue.items.length) return;
	if (drafts.size >= 20) {
		const oldest = drafts.keys().next().value;
		if (oldest) {
			clearTimeout(drafts.get(oldest)?.timer);
			drafts.delete(oldest);
		}
	}
	drafts.set(key, { text, queue, timer: setTimeout(() => drafts.delete(key), 30 * 60_000) });
}
export function useFollowUps(
	key: string,
	session: AcpSessionState,
	online: boolean,
	busy: boolean,
	send: (text: string) => Promise<AcpSessionState | undefined>,
) {
	const [draft, setDraft] = useState(() => drafts.get(key)?.text ?? "");
	const [state, dispatch] = useReducer(acpQueueReducer, key, (k) => {
		const saved = drafts.get(k)?.queue;
		return saved ? restoreQueue(saved.items, saved.paused) : emptyQueue();
	});
	const locked = useRef(false);
	const view = queueView(session, online);
	useLayoutEffect(() => {
		if (key) remember(key, draft, queueDraft(state));
	}, [key, draft, state]);
	useEffect(() => {
		if (!online && state.items.length) dispatch({ type: "hold", reason: state.sending ? "uncertain" : "stopped" });
	}, [online, state.sending, state.items.length]);
	const block = queueBlockReason(state, view);
	useEffect(() => {
		if (!key || busy || locked.current || block) return;
		const item = nextQueuedItem(state, view);
		if (!item) return;
		locked.current = true;
		dispatch({ type: "dispatch", id: item.id, view });
		void send(item.text)
			.then(
				(result) => {
					const turn = result && lastAssistantTurn(result.transcript);
					dispatch(turn ? { type: "sent", turnId: turn.id, turnStatus: turn.status } : { type: "sendFailed" });
				},
				() => dispatch({ type: "sendFailed" }),
			)
			.finally(() => {
				locked.current = false;
			});
	}, [block, busy, key, send, state, view]);
	const canQueue = !!key && online && canEnqueue(state, draft);
	const enqueue = () => {
		if (!canQueue) return;
		dispatch({ type: "enqueue", anchor: view.turnId, id: crypto.randomUUID(), text: draft });
		setDraft("");
	};
	const held = state.hold || block === "turn-mismatch" || block === "turn-not-done" || block === "session-error";
	const paused = state.paused || !!held;
	return {
		draft,
		setDraft,
		canQueue,
		enqueue,
		dispatch,
		count: state.items.length,
		panel: state.items.length > 0 && (
			<details className={styles.followUps} data-acp-queue="">
				<summary>
					{state.items.length} queued ·{" "}
					{state.sending ? "Sending" : paused ? "Paused — review" : "Waiting for turn"}
				</summary>
				{held && (
					<p>
						{state.hold === "uncertain" || state.hold === "restored"
							? "Check the transcript first. A message may already have arrived."
							: "Turn interrupted or changed. Review before continuing."}
					</p>
				)}
				<button
					className={styles.action}
					type="button"
					disabled={
						paused && (!online || !!state.sending || (view.turnStatus !== "done" && view.status !== "running"))
					}
					onClick={() => dispatch({ type: paused ? "resume" : "pause" })}
				>
					{paused ? "Resume queue" : "Pause"}
				</button>
				{state.items.map((item) => (
					<div key={item.id} className={styles.row}>
						<textarea
							aria-label="Queued message"
							className={styles.textarea}
							disabled={state.sending === item.id}
							value={item.text}
							readOnly
						/>
						<button
							type="button"
							className={styles.action}
							disabled={state.sending === item.id || !!draft}
							onClick={() => {
								setDraft(item.text);
								dispatch({ type: "remove", id: item.id });
							}}
						>
							Edit in composer
						</button>
						<button
							type="button"
							className={styles.action}
							disabled={state.sending === item.id}
							onClick={() => dispatch({ type: "remove", id: item.id })}
						>
							Remove
						</button>
					</div>
				))}
			</details>
		),
	};
}
