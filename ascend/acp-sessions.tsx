// Live ACP sessions & providers folded into Ascend's unified sidebar and Home model picker.
// Discovers ACP sessions in both Global (`pi` root) and every accessible Project workspace.
// Gracefully returns empty lists whenever `acp` is turned off.

import { PI_WORKSPACE, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { useRolePlaces, useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
	type AcpHarness,
	type AcpProviderId,
	type AcpProviderInfo,
	AcpProviderKind,
	type AcpSessionId,
	AcpSessionKind,
	type AcpSessionStatus,
} from "../acp/contract.ts";
import type { AcpBridgeProvider } from "../shared/acp-bridge.ts";
import { type SessionMeta, sameSessionMeta } from "./acp-meta.ts";
import type { Triage } from "./contract.ts";

export type AcpSessionItem = {
	readonly id: AcpSessionId;
	readonly workspace: WorkspaceId;
	readonly projectName: string;
	readonly name: string;
	readonly harness: AcpHarness;
	readonly model: string;
	readonly folder: string;
	readonly status: AcpSessionStatus;
	readonly updatedAt: number;
};

/** Whether an ACP session is currently tucked away (settled or snoozed). */
export function isAcpAway(
	item: Pick<AcpSessionItem, "status" | "updatedAt">,
	kept: Triage | undefined,
	now: number,
): boolean {
	if (kept === undefined) return false;
	const state = acpStatusToState(item.status);
	if (state === "working" || state === "waiting" || state === "failed") return false;
	if (kept.snoozedUntil > now) return true;
	return kept.settledAt > 0 && item.updatedAt <= kept.settledAt;
}

export function acpHarnessLabel(harness: AcpHarness): string {
	switch (harness) {
		case "antigravity":
			return "Antigravity";
		case "mistral-vibe":
			return "Mistral Vibe";
		case "custom":
			return "ACP";
	}
}

export function acpStatusToState(status: AcpSessionStatus): "waiting" | "failed" | "working" | "quiet" {
	switch (status) {
		case "running":
			return "working";
		case "waiting_permission":
		case "waiting_elicitation":
			return "waiting";
		case "error":
			return "failed";
		default:
			return "quiet";
	}
}

const SESSION_READ = ["session"] as const;
const PROVIDER_READ = ["info"] as const;
const ANY_PLACE = {} as const;

type WorkspaceThingRow = {
	readonly thing: ThingId;
	readonly name: string;
	readonly workspace: WorkspaceId;
	readonly projectName: string;
};

/** Subscribes to `AcpSessionKind` things across `pi` root and all accessible Projects. */
export function useAcpSessions(pi: WorkspaceId) {
	const rootThings = useThings(pi, { kind: AcpSessionKind });
	const rootRows = rootThings.kind === "ready" ? rootThings.rows : [];
	const places = useRolePlaces(pi, ANY_PLACE);
	const projects = useMemo(() => {
		if (places.kind !== "ready" || pi === PI_WORKSPACE) return [];
		return places.rows
			.filter((row) => row.workspace !== pi && row.kind === Project.name)
			.map((row) => ({
				workspace: row.workspace,
				name: row.path.at(-1)?.name ?? "Project",
			}));
	}, [places, pi]);

	const [projectRowsByWs, setProjectRowsByWs] = useState<ReadonlyMap<WorkspaceId, readonly WorkspaceThingRow[]>>(
		() => new Map(),
	);
	const reportWorkspaceRows = useCallback((workspace: WorkspaceId, next: readonly WorkspaceThingRow[] | undefined) => {
		setProjectRowsByWs((current) => {
			const prev = current.get(workspace);
			if (
				prev !== undefined &&
				next !== undefined &&
				prev.length === next.length &&
				prev.every(
					(r, i) =>
						r.thing === next[i]?.thing && r.name === next[i]?.name && r.projectName === next[i]?.projectName,
				)
			)
				return current;
			if (prev === undefined && (next === undefined || next.length === 0)) return current;
			const copy = new Map(current);
			if (next === undefined || next.length === 0) copy.delete(workspace);
			else copy.set(workspace, next);
			return copy;
		});
	}, []);

	// Clean up stale entries when a project is removed.
	const projectIds = useMemo(() => new Set(projects.map((p) => p.workspace)), [projects]);
	const allRows = useMemo<readonly WorkspaceThingRow[]>(() => {
		const seen = new Set<string>();
		const combined: WorkspaceThingRow[] = [];
		for (const row of rootRows) {
			seen.add(row.thing);
			combined.push({ thing: row.thing, name: row.name, workspace: pi, projectName: "No project" });
		}
		for (const [ws, list] of projectRowsByWs) {
			if (!projectIds.has(ws)) continue;
			for (const row of list) {
				if (seen.has(row.thing)) continue;
				seen.add(row.thing);
				combined.push(row);
			}
		}
		return combined;
	}, [rootRows, projectRowsByWs, projectIds, pi]);

	const [meta, setMeta] = useState<ReadonlyMap<string, SessionMeta>>(() => new Map());

	const report = useCallback((id: string, next: SessionMeta | undefined) => {
		setMeta((current) => {
			if (sameSessionMeta(current.get(id), next)) return current;
			const copy = new Map(current);
			if (next === undefined) copy.delete(id);
			else copy.set(id, next);
			return copy;
		});
	}, []);

	const items = useMemo<readonly AcpSessionItem[]>(() => {
		return allRows
			.map((row): AcpSessionItem => {
				const live = meta.get(row.thing);
				return {
					id: row.thing as AcpSessionId,
					workspace: row.workspace,
					projectName: row.projectName,
					name: row.name,
					harness: live?.harness ?? "custom",
					model: live?.model ?? "",
					folder: live?.folder ?? "",
					status: live?.status ?? "idle",
					updatedAt: live?.updatedAt ?? 0,
				};
			})
			.sort((a, b) => b.updatedAt - a.updatedAt);
	}, [allRows, meta]);

	const watch = useMemo(
		() =>
			pi === PI_WORKSPACE ? null : (
				<>
					{projects.map((project) => (
						<WatchProjectAcpThings
							key={project.workspace}
							onReport={reportWorkspaceRows}
							projectName={project.name}
							workspace={project.workspace}
						/>
					))}
					{allRows.map((row) => (
						<WatchAcpSession
							key={`${row.workspace}:${row.thing}`}
							onReport={report}
							thing={row.thing}
							workspace={row.workspace}
						/>
					))}
				</>
			),
		[pi, projects, reportWorkspaceRows, allRows, report],
	);

	return { items, watch };
}

const WatchProjectAcpThings = memo(function WatchProjectAcpThings({
	workspace,
	projectName,
	onReport,
}: {
	readonly workspace: WorkspaceId;
	readonly projectName: string;
	readonly onReport: (workspace: WorkspaceId, rows: readonly WorkspaceThingRow[] | undefined) => void;
}) {
	const things = useThings(workspace, { kind: AcpSessionKind });
	const rows = things.kind === "ready" ? things.rows : undefined;
	useEffect(() => {
		if (rows === undefined) return;
		onReport(
			workspace,
			rows.map((row) => ({ thing: row.thing, name: row.name, workspace, projectName })),
		);
	}, [workspace, projectName, rows, onReport]);
	useEffect(() => () => onReport(workspace, undefined), [workspace, onReport]);
	return null;
});

const WatchAcpSession = memo(function WatchAcpSession({
	workspace,
	thing,
	onReport,
}: {
	readonly workspace: WorkspaceId;
	readonly thing: ThingId;
	readonly onReport: (id: string, meta: SessionMeta | undefined) => void;
}) {
	const hold = useThing(AcpSessionKind, workspace, thing as AcpSessionId, SESSION_READ);
	const session = hold.kind === "ready" ? hold.held.data.session : undefined;
	useEffect(() => {
		if (session === undefined) return;
		onReport(thing, {
			harness: session.harness,
			model: session.model,
			folder: session.folder,
			status: session.status,
			updatedAt: session.updatedAt,
		});
	}, [thing, session, onReport]);
	return null;
});

/** Subscribes to `AcpProviderKind` things in `pi` root so Home's tabbed Model Picker can show ACP tabs. */
export function useAcpProviders(pi: WorkspaceId) {
	const things = useThings(pi, { kind: AcpProviderKind });
	const rows = things.kind === "ready" ? things.rows : [];
	const [infos, setInfos] = useState<ReadonlyMap<string, AcpProviderInfo>>(() => new Map());

	const report = useCallback((id: string, info: AcpProviderInfo | undefined) => {
		setInfos((current) => {
			if (current.get(id) === info) return current;
			const copy = new Map(current);
			if (info === undefined) copy.delete(id);
			else copy.set(id, info);
			return copy;
		});
	}, []);

	const providers = useMemo<readonly AcpBridgeProvider[]>(() => {
		return rows.map((row): AcpBridgeProvider => {
			const info = infos.get(row.thing);
			const auth = info?.auth.status ?? "unknown";
			return {
				providerId: row.thing as AcpProviderId,
				name: row.name,
				harness: info?.harness ?? "custom",
				ready: auth === "authenticated",
				statusLabel: auth === "authenticated" ? "Ready" : auth === "unknown" ? "Not probed" : auth,
				models: info?.models ?? [],
			};
		});
	}, [rows, infos]);

	const watch = useMemo(
		() =>
			pi === PI_WORKSPACE
				? null
				: rows.map((row) => (
						<WatchAcpProvider key={row.thing} onReport={report} thing={row.thing} workspace={pi} />
					)),
		[pi, rows, report],
	);

	return { providers, watch };
}

const WatchAcpProvider = memo(function WatchAcpProvider({
	workspace,
	thing,
	onReport,
}: {
	readonly workspace: WorkspaceId;
	readonly thing: ThingId;
	readonly onReport: (id: string, info: AcpProviderInfo | undefined) => void;
}) {
	const hold = useThing(AcpProviderKind, workspace, thing as AcpProviderId, PROVIDER_READ);
	const info = hold.kind === "ready" ? hold.held.data.info : undefined;
	useEffect(() => {
		if (info !== undefined) onReport(thing, info);
	}, [thing, info, onReport]);
	return null;
});
