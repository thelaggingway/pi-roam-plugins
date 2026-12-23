// The sessions as Ascend and its views list them: every one the reader has, the last touched first, with where it stands.

import {
	type Context,
	type EpochMs,
	PI_WORKSPACE,
	type SelectionRow,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { SessionSummary } from "@earendil-works/pi-roam/v1/sessions";
import { useSelection, useTargetNames, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { markOf } from "@earendil-works/pi-roam/v1/web/sessions";
import { useMemo } from "react";
import { AscendApp, EverySession } from "../../ascend/contract.ts";

export type Session = {
	readonly id: SessionId;
	readonly name: string;
	readonly project: WorkspaceId;
	readonly projectName: string;
	readonly at: EpochMs;
	/** The newest final answer; 0 before the first. */
	readonly answeredAt: number;
	/** `waiting`: it asks for someone; `ready`: it answered and hasn't been read; `quiet`: neither, and not working. */
	readonly state: "waiting" | "failed" | "working" | "ready" | "quiet";
	readonly row: SelectionRow<SessionId>;
};
export type Project = { readonly id: WorkspaceId; readonly name: string; readonly sessions: readonly Session[] };

export type Sessions = {
	readonly error: string | undefined;
	readonly loading: boolean;
	readonly rows: readonly Session[];
	readonly projects: readonly Project[];
	/** Loads older ones; none: these are all. */
	readonly more: ((ctx: Context) => Promise<unknown>) | undefined;
};

function stateOf(row: SelectionRow): Session["state"] {
	if (row.attention === "needs-you") return "waiting";
	const mark = markOf(row);
	return mark === "unread" ? "ready" : mark === "idle" ? "quiet" : mark;
}

/** `pi`: Pi's own id; a session right in it is in no project. */
export function useSessions(pi: WorkspaceId): Sessions {
	// The rail and embedded views share one paged window across history entries.
	const list = useSelection(EverySession, { workspace: PI_WORKSPACE, screen: AscendApp });
	const found = list.kind === "ready" ? list.rows : undefined;
	const parents = useMemo(() => [...new Set((found ?? []).map((row) => row.parent))], [found]);
	const names = useTargetNames(useMemo(() => ({ workspaces: parents, things: [] }), [parents]));
	return useMemo(() => {
		const rows = (found ?? []).map(
			(row): Session => ({
				id: row.row as SessionId,
				name: row.name,
				project: row.parent,
				projectName: row.parent === pi ? "No project" : (names.workspaces.get(row.parent)?.name ?? ""),
				at: row.touchedAt,
				// Cast: the things layer checks a session's summary against its kind's.
				answeredAt: (row.summary as SessionSummary | null)?.answeredAt ?? 0,
				state: stateOf(row),
				row: row as SelectionRow<SessionId>,
			}),
		);
		const projects = new Map<WorkspaceId, Session[]>();
		for (const session of rows) {
			const held = projects.get(session.project);
			if (held === undefined) projects.set(session.project, [session]);
			else held.push(session);
		}
		return {
			error: list.kind === "failed" ? list.error : undefined,
			loading: list.kind === "loading",
			rows,
			projects: [...projects].map(([id, sessions]) => ({ id, name: sessions[0]?.projectName ?? "", sessions })),
			more: list.kind === "ready" && list.moreAfter ? list.more : undefined,
		};
	}, [found, names, list, pi]);
}

const INFO = ["info"] as const;

/** Pi's own id; `PI_WORKSPACE`, which stands for it in a few lists only, until it is known. */
export function usePi(): WorkspaceId {
	const root = useWorkspace(PI_WORKSPACE, INFO);
	return root.kind === "ready" ? root.held.data.info.workspace : PI_WORKSPACE;
}
