// Pure queue logic for safe ACP follow-up prompts.
//
// The queue holds bounded FIFO text follow-ups and only advances after a successful turn.
// It has no I/O, timers or automatic sends: the React layer reads `nextQueuedItem` (or
// `queueBlockReason`), calls the `prompt` action, and reports the outcome with `sent` or
// `sendFailed`. Safety holds stop the queue on stop, disconnect, failure, uncertain delivery
// and restoration; only an explicit `resume` releases a hold (except `disconnected` clearing
// itself when the page reconnects without an in-flight send).

import { maxPrompt } from "./attachments.ts";
import type { AcpSessionState, AcpTranscriptItem } from "./contract.ts";

/** Maximum number of pending follow-ups kept in the queue. */
export const MAX_QUEUE_ITEMS = 20;

/** Maximum length of one queued follow-up (same bound as a single prompt). */
export const MAX_QUEUE_TEXT = maxPrompt;

/** One queued follow-up. `id` is caller-supplied (for example `crypto.randomUUID()`). */
export interface AcpQueueItem {
	readonly id: string;
	readonly text: string;
}

/** Why the queue is held. */
export type AcpQueueHold = "stopped" | "disconnected" | "failed" | "uncertain" | "restored";

/** Holds a caller can set directly. */
export type AcpQueueHoldReason = Exclude<AcpQueueHold, "restored">;

export interface AcpQueueState {
	/** Pending follow-ups in FIFO order. The item being sent stays at the head until `sent`. */
	readonly items: readonly AcpQueueItem[];
	/** User paused the queue. */
	readonly paused: boolean;
	/** Automatic safety hold; blocks sending until `resume`. */
	readonly hold: AcpQueueHold | null;
	/**
	 * Id of the assistant turn that must be the latest completed turn before the next send.
	 * `null` means unanchored: the next successful turn is accepted (fresh, resumed or restored queue).
	 * `dispatch` records the previous turn id; `sent` records the new turn id.
	 */
	readonly expectedPreviousTurnId: string | null;
	/** Id of the queue item whose prompt call is currently in flight. */
	readonly sending: string | null;
}

/** What the queue needs to know about the live session and page connection. */
export interface AcpQueueView {
	readonly connected: boolean;
	readonly status: AcpSessionState["status"];
	/** Latest assistant turn id, if any. */
	readonly turnId: string | null;
	/** Latest assistant turn status, if any. */
	readonly turnStatus: AcpTranscriptItem["status"] | null;
}

/** Why the queue is not sending right now (`null` means ready). */
export type AcpQueueBlock =
	| "empty"
	| "sending"
	| "paused"
	| "disconnected"
	| "held"
	| "busy"
	| "session-error"
	| "turn-mismatch"
	| "turn-not-done";

export type AcpQueueAction =
	| { readonly type: "enqueue"; readonly anchor?: string | null; readonly id: string; readonly text: string }
	| { readonly type: "edit"; readonly id: string; readonly text: string }
	| { readonly type: "remove"; readonly id: string }
	| { readonly type: "clear" }
	| { readonly type: "pause" }
	| { readonly type: "resume" }
	| { readonly type: "setPaused"; readonly paused: boolean }
	| { readonly type: "dispatch"; readonly id: string; readonly view: AcpQueueView }
	| { readonly type: "sent"; readonly turnId: string | null; readonly turnStatus: AcpTranscriptItem["status"] | null }
	| { readonly type: "sendFailed" }
	| { readonly type: "hold"; readonly reason: AcpQueueHoldReason }
	| { readonly type: "connection"; readonly connected: boolean }
	| { readonly type: "restore"; readonly items: readonly unknown[]; readonly paused?: boolean };

/** Persisted draft shape for the queue. */
export interface AcpQueueDraft {
	readonly items: readonly AcpQueueItem[];
	readonly paused: boolean;
}

/** A fresh empty queue. */
export function emptyQueue(): AcpQueueState {
	return { items: [], paused: false, hold: null, expectedPreviousTurnId: null, sending: null };
}

/** Trims follow-up text; returns `null` when empty or above the prompt bound. */
export function normalizeQueueText(text: string): string | null {
	const trimmed = text.trim();
	if (trimmed.length === 0 || trimmed.length > MAX_QUEUE_TEXT) return null;
	return trimmed;
}

/** Whether an item with this text (and optional id) can be enqueued right now. */
export function canEnqueue(state: AcpQueueState, text: string, id?: string): boolean {
	if (state.items.length >= MAX_QUEUE_ITEMS) return false;
	if (id !== undefined && (!id || state.items.some((item) => item.id === id))) return false;
	return normalizeQueueText(text) !== null;
}

/** Latest assistant turn in a transcript, if any. */
export function lastAssistantTurn(transcript: readonly AcpTranscriptItem[]): AcpTranscriptItem | null {
	for (let index = transcript.length - 1; index >= 0; index--) {
		const item = transcript[index];
		if (item?.role === "assistant") return item;
	}
	return null;
}

/** Builds the queue view from the live session state and page connection. */
export function queueView(session: Pick<AcpSessionState, "status" | "transcript">, connected: boolean): AcpQueueView {
	const turn = lastAssistantTurn(session.transcript);
	return { connected, status: session.status, turnId: turn?.id ?? null, turnStatus: turn?.status ?? null };
}

/** Why the next queued item cannot be sent right now; `null` when it can. */
export function queueBlockReason(state: AcpQueueState, view: AcpQueueView): AcpQueueBlock | null {
	if (state.items.length === 0) return "empty";
	if (state.sending !== null) return "sending";
	if (state.paused) return "paused";
	if (!view.connected) return "disconnected";
	if (state.hold !== null) return "held";
	if (view.status === "running" || view.status === "waiting_permission" || view.status === "waiting_elicitation") {
		return "busy";
	}
	if (view.status === "error") return "session-error";
	if (state.expectedPreviousTurnId !== null && view.turnId !== state.expectedPreviousTurnId) return "turn-mismatch";
	if (view.turnStatus !== "done") return "turn-not-done";
	return null;
}

/** Head item to send now, or `null` when the queue must wait. */
export function nextQueuedItem(state: AcpQueueState, view: AcpQueueView): AcpQueueItem | null {
	return queueBlockReason(state, view) === null ? (state.items[0] ?? null) : null;
}

/** Serializable draft for persistence (in-flight state and turn ids are intentionally omitted). */
export function queueDraft(state: AcpQueueState): AcpQueueDraft {
	return { items: state.items.map((item) => ({ id: item.id, text: item.text })), paused: state.paused };
}

/** Restores a persisted draft. The restored queue is always held until an explicit `resume`. */
export function restoreQueue(items: readonly unknown[], paused?: unknown): AcpQueueState {
	const restored: AcpQueueItem[] = [];
	const seen = new Set<string>();
	for (const entry of items) {
		if (restored.length >= MAX_QUEUE_ITEMS) break;
		if (typeof entry !== "object" || entry === null) continue;
		const record = entry as Record<string, unknown>;
		if (typeof record.id !== "string" || typeof record.text !== "string") continue;
		const id = record.id.trim();
		if (!id || seen.has(id)) continue;
		const text = normalizeQueueText(record.text);
		if (text === null) continue;
		seen.add(id);
		restored.push({ id, text });
	}
	if (restored.length === 0) return emptyQueue();
	return { items: restored, paused: paused === true, hold: "restored", expectedPreviousTurnId: null, sending: null };
}

/** Pure reducer for the follow-up queue. */
export function acpQueueReducer(state: AcpQueueState, action: AcpQueueAction): AcpQueueState {
	switch (action.type) {
		case "enqueue": {
			if (!canEnqueue(state, action.text, action.id)) return state;
			const text = normalizeQueueText(action.text);
			if (text === null) return state;
			return {
				...state,
				expectedPreviousTurnId: state.items.length ? state.expectedPreviousTurnId : (action.anchor ?? null),
				items: [...state.items, { id: action.id, text }],
			};
		}
		case "edit": {
			if (state.sending === action.id) return state;
			const text = normalizeQueueText(action.text);
			if (text === null) return state;
			let changed = false;
			const items = state.items.map((item) => {
				if (item.id !== action.id || item.text === text) return item;
				changed = true;
				return { ...item, text };
			});
			return changed ? { ...state, items } : state;
		}
		case "remove": {
			if (state.sending === action.id) return state;
			const items = state.items.filter((item) => item.id !== action.id);
			if (items.length === state.items.length) return state;
			return { ...state, items, hold: items.length === 0 ? null : state.hold };
		}
		case "clear": {
			if (state.sending !== null) {
				const items = state.items.filter((item) => item.id === state.sending);
				return items.length === state.items.length ? state : { ...state, items };
			}
			if (state.items.length === 0 && state.hold === null) return state;
			return { ...state, items: [], hold: null };
		}
		case "pause":
			return state.paused ? state : { ...state, paused: true };
		case "resume":
			return {
				...state,
				paused: false,
				hold: null,
				expectedPreviousTurnId: state.sending === null ? null : state.expectedPreviousTurnId,
			};
		case "dispatch": {
			if (queueBlockReason(state, action.view) !== null) return state;
			const head = state.items[0];
			if (!head || head.id !== action.id) return state;
			return { ...state, sending: action.id, expectedPreviousTurnId: action.view.turnId };
		}
		case "sent": {
			const sending = state.sending;
			if (sending === null) return state;
			if (!state.items.some((item) => item.id === sending)) return { ...state, sending: null };
			const items = state.items.filter((item) => item.id !== sending);
			const newTurn = action.turnId !== null && action.turnId !== state.expectedPreviousTurnId;
			if (newTurn && action.turnStatus === "done") {
				return {
					...state,
					items,
					sending: null,
					expectedPreviousTurnId: action.turnId,
					hold: items.length === 0 ? null : state.hold,
				};
			}
			if (newTurn && action.turnStatus === "cancelled") {
				return {
					...state,
					items,
					sending: null,
					expectedPreviousTurnId: action.turnId,
					hold: items.length === 0 ? null : (state.hold ?? "stopped"),
				};
			}
			if (newTurn && action.turnStatus === "error") {
				return {
					...state,
					items,
					sending: null,
					expectedPreviousTurnId: action.turnId,
					hold: items.length === 0 ? null : (state.hold ?? "failed"),
				};
			}
			return { ...state, sending: null, hold: "uncertain" };
		}
		case "sendFailed":
			if (state.sending === null) return state;
			return { ...state, sending: null, hold: state.hold ?? "uncertain" };
		case "hold":
			return state.hold === action.reason ? state : { ...state, hold: action.reason };
		case "connection": {
			if (action.connected) return state.hold === "disconnected" ? { ...state, hold: null } : state;
			if (state.sending !== null) return { ...state, sending: null, hold: "uncertain" };
			return state.hold === null ? { ...state, hold: "disconnected" } : state;
		}
		case "restore":
			return restoreQueue(action.items, action.paused);
		case "setPaused":
			return action.paused === state.paused ? state : { ...state, paused: action.paused };
		default:
			return state;
	}
}
