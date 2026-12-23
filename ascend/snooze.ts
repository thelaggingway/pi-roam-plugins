import { type RequestId, RequestInbox, type SessionId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo } from "react";
import type { Session } from "../shared/sessions/sessions.ts";
import { type AcpSessionItem, acpStatusToState } from "./acp-sessions.tsx";
import type { TriageDesk } from "./use-triage.ts";

// Pi 1.10 publishes failures in SelectionRow. Permission prompts live in the person's Inbox,
// independently of the session's busy flag. Only hold it while there are active snoozes.
export function useSnoozeWake(
	sessions: readonly Session[],
	triage: TriageDesk,
	now: number,
	acpSessions: readonly AcpSessionItem[] = [],
) {
	const snoozes = useMemo(() => {
		const active = new Map<SessionId, number>();
		for (const row of triage.of.values()) if (row.snoozedUntil > now) active.set(row.session, row.snoozedUntil);
		return active;
	}, [triage.of, now]);
	const hold = useHeld(RequestInbox, snoozes.size ? {} : undefined, ["revision"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const { overlap } = useAction(held);
	const wake = triage.wake;
	useEffect(() => {
		if (!snoozes.size) return;
		for (const session of sessions) {
			const until = snoozes.get(session.id);
			if (until && (session.state === "waiting" || session.state === "failed")) wake(session.id, until);
		}
		for (const item of acpSessions) {
			const id = item.id as unknown as SessionId;
			const until = snoozes.get(id);
			const state = acpStatusToState(item.status);
			if (until && (state === "waiting" || state === "failed")) wake(id, until);
		}
	}, [snoozes, sessions, acpSessions, wake]);
	useEffect(() => {
		if (!held || revision === undefined) return;
		let active = true;
		void overlap(async (ctx) => {
			let after: RequestId | undefined;
			do {
				const page = await held.plain.actionablePage({ limit: 100, ...(after ? { after } : {}) }, ctx);
				if (!active) return;
				for (const row of page.rows) {
					const id = row.conversation?.session ?? (row.workspace as SessionId);
					const until = snoozes.get(id);
					if (until) wake(id, until);
				}
				after = page.next;
			} while (after);
		});
		return () => {
			active = false;
		};
	}, [held, overlap, snoozes, wake, revision]);
}
