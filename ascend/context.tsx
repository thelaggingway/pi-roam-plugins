import type { SessionId } from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld, useLinks, useRolePlaces } from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useEffect } from "react";
import type { ContextItem, SourceProps } from "../context-hub/contract.web.ts";
import { namedReferences } from "../shared/named-references.ts";
import { usePi } from "../shared/sessions/sessions.ts";
import { pullOf } from "./pulls.ts";
import { PullList } from "./pulls-contract.ts";

const ANY_PLACE = {} as const;
export function SessionReferences({ report, session, workspace, query, inline, surface }: SourceProps) {
	const pi = usePi();
	const places = useRolePlaces(pi, ANY_PLACE);
	const rows = places.kind === "ready" ? places.rows : undefined;
	useEffect(() => {
		const sessions = (rows ?? []).filter((row) => row.kind === SessionWorkspace.name);
		const current = sessions.find((row) => row.workspace === (session ?? workspace));
		const local = current?.path.at(-2)?.workspace ?? (current ? pi : workspace);
		const items = namedReferences(
			"session",
			"Sessions",
			sessions.map((row) => {
				const parent = row.path.at(-2)?.workspace ?? pi;
				return {
					id: row.workspace,
					name: row.name,
					hint:
						row.path
							.slice(0, -1)
							.map((p) => p.name)
							.join(" / ") || "Global",
					omit: row === current || !!(inline && surface !== "acp" && parent === local),
				};
			}),
			query,
		);
		report({ items, loading: places.kind === "loading" });
	}, [pi, rows, places.kind, session, workspace, query, inline, surface, report]);
	return null;
}
export function Projects({ report, session, workspace }: SourceProps) {
	const pi = usePi();
	const places = useRolePlaces(pi, ANY_PLACE);
	const rows = places.kind === "ready" ? places.rows : undefined;
	const links = useLinks();
	useEffect(() => {
		if (!rows) {
			report({ items: [], loading: places.kind === "loading" });
			return;
		}
		const path = rows.find((row) => row.workspace === (session ?? workspace))?.path;
		const items: ContextItem[] = [];
		for (const row of rows) {
			if (row.kind !== Project.name) continue;
			const current = row.workspace === workspace || path?.some((part) => part.workspace === row.workspace);
			if (!current && items.length >= 80) continue;
			const name = row.path.map((part) => part.name).join(" / ") || row.name;
			const item = {
				id: row.workspace,
				label: row.name,
				hint: current ? `Current project · ${name}` : name,
				text: `Project: ${name} (${row.workspace})`,
				open: () => links.open({ kind: "workspace", workspace: row.workspace }, { kind: "app", app: CodingApp }),
				openLabel: "Open project",
			};
			if (current) items.unshift(item);
			else items.push(item);
		}
		report({ items: items.slice(0, 80) });
	}, [rows, places.kind, session, workspace, links, report]);
	return null;
}

export function Devices({ report, workspace, session }: SourceProps) {
	const devices = useMachines(session ?? workspace);
	const rows = devices.kind === "ready" ? devices.rows : undefined;
	useEffect(() => {
		const items = (rows ?? [])
			.filter((row) => row.access !== "none" && row.status === "ready")
			.slice(0, 80)
			.map((row) => ({
				id: row.machine,
				label: row.name,
				hint: row.access === "read" ? "Read only" : "Available",
				text: `Device: ${row.name} (${row.machine})`,
			}));
		report({ items, loading: devices.kind === "loading" });
	}, [rows, devices.kind, report]);
	return null;
}

export function LinkedPulls({ session, report }: SourceProps) {
	return session ? <SessionPulls session={session} report={report} /> : null;
}

// The rail's pills can refresh via gh. Only read the access-filtered local index here.
function SessionPulls({ session, report }: { session: SessionId; report: SourceProps["report"] }) {
	const hold = useHeld(PullList, {}, ["revision"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const { overlap } = useAction(held);
	useEffect(() => {
		if (!held || revision === undefined) {
			report({ items: [], loading: hold.kind === "loading" });
			return;
		}
		let active = true;
		report({ items: [], loading: true });
		void overlap((ctx) => held.plain.list({ sessions: [session] }, ctx)).then((result) => {
			if (!active) return;
			if (result.kind !== "done") {
				report({ items: [], notice: "Could not read linked pull requests." });
				return;
			}
			const items: ContextItem[] = [];
			const repos = new Set<string>();
			for (const row of result.value.rows) {
				const pull = pullOf(row.url);
				if (!pull || row.session !== session) continue;
				repos.add(pull.repo);
				items.push({
					id: pull.url,
					label: `${pull.repo}#${pull.number}`,
					hint: row.state ? `Cached · ${row.isDraft ? "Draft · " : ""}${row.state}` : "Linked pull request",
					text: pull.url,
				});
			}
			for (const repo of repos)
				items.push({
					id: repo,
					label: repo,
					hint: "Repository from a linked PR",
					text: `https://github.com/${repo}`,
				});
			report({ items: items.slice(0, 80) });
		});
		return () => {
			active = false;
		};
	}, [held, hold.kind, revision, overlap, session, report]);
	return null;
}
