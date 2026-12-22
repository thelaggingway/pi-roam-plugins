// Live ACP sessions & providers folded into Ascend's unified sidebar and Home model picker.
// Gracefully returns empty lists whenever `yash.acp` is turned off.

import { PI_WORKSPACE, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useMemo, useState } from "react";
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

export type AcpSessionItem = {
	readonly id: AcpSessionId;
	readonly workspace: WorkspaceId;
	readonly name: string;
	readonly harness: AcpHarness;
	readonly model: string;
	readonly folder: string;
	readonly status: AcpSessionStatus;
	readonly updatedAt: number;
};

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

type SessionMeta = {
	readonly harness: AcpHarness;
	readonly model: string;
	readonly folder: string;
	readonly status: AcpSessionStatus;
	readonly updatedAt: number;
};

/** Subscribes to `AcpSessionKind` things in `pi` root and returns live items + tiny invisible watchers. */
export function useAcpSessions(pi: WorkspaceId) {
	const things = useThings(pi, { kind: AcpSessionKind });
	const rows = things.kind === "ready" ? things.rows : [];
	const [meta, setMeta] = useState<ReadonlyMap<string, SessionMeta>>(() => new Map());

	const report = useCallback((id: string, next: SessionMeta | undefined) => {
		setMeta((current) => {
			const prev = current.get(id);
			if (
				prev?.status === next?.status &&
				prev?.model === next?.model &&
				prev?.harness === next?.harness &&
				prev?.folder === next?.folder &&
				prev?.updatedAt === next?.updatedAt
			)
				return current;
			const copy = new Map(current);
			if (next === undefined) copy.delete(id);
			else copy.set(id, next);
			return copy;
		});
	}, []);

	const items = useMemo<readonly AcpSessionItem[]>(() => {
		return rows
			.map((row): AcpSessionItem => {
				const live = meta.get(row.thing);
				return {
					id: row.thing as AcpSessionId,
					workspace: pi,
					name: row.name,
					harness: live?.harness ?? "custom",
					model: live?.model ?? "",
					folder: live?.folder ?? "",
					status: live?.status ?? "idle",
					updatedAt: live?.updatedAt ?? 0,
				};
			})
			.sort((a, b) => b.updatedAt - a.updatedAt);
	}, [rows, meta, pi]);

	const watch =
		pi === PI_WORKSPACE
			? null
			: rows.map((row) => <WatchAcpSession key={row.thing} onReport={report} thing={row.thing} workspace={pi} />);

	return { items, watch };
}

function WatchAcpSession({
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
}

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

	const watch =
		pi === PI_WORKSPACE
			? null
			: rows.map((row) => <WatchAcpProvider key={row.thing} onReport={report} thing={row.thing} workspace={pi} />);

	return { providers, watch };
}

function WatchAcpProvider({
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
}
