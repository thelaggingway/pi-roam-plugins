import { PI_WORKSPACE, type SessionId } from "@earendil-works/pi-roam/v1";
import { homePath, navigate, useHeld, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useRef } from "react";
import { AscendApp } from "../ascend/contract.ts";
import type { ContextItem, SourceProps } from "../context-hub/contract.web.ts";
import { usePi, useSessions } from "../shared/sessions/sessions.ts";
import { Spaces } from "./spaces.ts";
import { SwarmsPreference } from "./swarm.ts";

const ROLES = [
	{
		id: "lead",
		label: "Lead · delegation plan",
		text: "Draft a delegation plan with worker responsibilities, dependencies and acceptance criteria. Wait for approval before dispatching.",
	},
	{
		id: "builder",
		label: "Builder · implementation",
		text: "Proposed builder role: outline implementation steps, owned files and tests. Do not make changes yet.",
	},
	{
		id: "reviewer",
		label: "Reviewer · read-only",
		text: "Proposed reviewer role: check correctness, regressions and missing tests without modifying files.",
	},
] as const;
const BOARD = ["board"] as const;
const NO_READ = [] as const;
const SUBAGENTS = ["subagents"] as const;
function open() {
	navigate(homePath(["swarm"], AscendApp));
}
export function SwarmReferences({ workspace, report }: SourceProps) {
	const pi = usePi();
	const place = useWorkspace(pi, NO_READ);
	const canStart = pi !== PI_WORKSPACE && place.kind === "ready" && place.held.can.make !== undefined;
	const sessions = useSessions(pi);
	const [swarms] = usePreference(SwarmsPreference);
	const hold = useHeld(Spaces, {}, BOARD);
	const spaces = hold.kind === "ready" ? hold.held.data.board.spaces : undefined;
	// Selection hooks can rebuild rows on render. Compare only visible fields, not object identity.
	const last = useRef("");
	useEffect(() => {
		const items: ContextItem[] = ROLES.map((role) =>
			canStart ? { ...role, open, openLabel: "Open Swarm setup" } : role,
		);
		const visible = new Map(
			sessions.rows
				.filter(
					(row) =>
						workspace === pi || workspace === PI_WORKSPACE || row.project === workspace || row.id === workspace,
				)
				.map((row) => [row.id, row.name] as const),
		);
		for (const s of spaces ?? []) {
			if (items.length >= 80) break;
			if (s.archived || !(workspace === pi || workspace === PI_WORKSPACE || s.policy.workspace === workspace))
				continue;
			items.push({
				id: s.key,
				label: s.policy.name,
				hint: "Swarm space · open Lead",
				text: `Swarm space: ${s.policy.name}`,
				open: () => navigate(homePath(["swarm", "space", s.key], AscendApp)),
				openLabel: "Open space",
			});
		}
		for (const { session } of swarms) {
			if (items.length >= 80) break;
			const title = visible.get(session as SessionId);
			if (title === undefined) continue;
			items.push({
				id: session,
				label: title || "Swarm",
				hint: "Existing swarm · Lead",
				text: `Swarm Lead session: ${session}`,
				open: () => navigate(homePath(["swarm", session], AscendApp)),
				openLabel: "Review swarm",
			});
		}
		const result = { items, loading: sessions.loading };
		const key = JSON.stringify(result);
		if (key === last.current) return;
		last.current = key;
		report(result);
	}, [canStart, pi, workspace, sessions.rows, sessions.loading, spaces, swarms, report]);
	return null;
}
export function WorkerReferences({ session, report }: SourceProps) {
	useEffect(() => {
		if (!session) report({ items: [], notice: "Choose a Pi session to see workers." });
	}, [session, report]);
	return session ? <Workers session={session} report={report} /> : null;
}
function Workers({ session, report }: { session: SessionId; report: SourceProps["report"] }) {
	const agent = useSessionAgent(session, SUBAGENTS);
	const kind = agent.kind;
	const rows = agent.kind === "ready" ? agent.held.data.subagents.rows : undefined;
	const last = useRef("");
	useEffect(() => {
		if (!rows) {
			last.current = "";
			report(kind === "loading" ? { items: [], loading: true } : { items: [], notice: "Workers unavailable." });
			return;
		}
		const result = {
			items: rows.slice(0, 80).map(({ conversation, name, run }) => ({
				id: conversation,
				label: name,
				hint: `Worker · ${run.kind}`,
				text: `Draft a follow-up for worker ${JSON.stringify(name)} (conversation: ${conversation}) for my review. Do not send it.`,
				open: () => navigate(homePath(["session", session, conversation], AscendApp)),
				openLabel: "Review worker",
			})),
			notice: rows.length === 0 ? "No workers in this session." : undefined,
		};
		const key = JSON.stringify([session, result]);
		if (key === last.current) return;
		last.current = key;
		report(result);
	}, [session, rows, kind, report]);
	return null;
}
