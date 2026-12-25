import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { useRolePlaces, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ContextItem, ContextReport, SourceProps } from "../context-hub/contract.web.ts";
import { useAcpProviders } from "../shared/acp-providers.tsx";
import { namedReferences } from "../shared/named-references.ts";
import { AcpSessionKind } from "./contract.ts";

const INFO = ["info"] as const;
const LIMIT = 80;

// These references are plain data. Loading subscriptions can return fresh arrays on every render.
function useReferenceReport(report: SourceProps["report"], result: ContextReport) {
	const previous = useRef<{ report: SourceProps["report"]; signature: string } | null>(null);
	useEffect(() => {
		const signature = JSON.stringify(result);
		if (previous.current?.report === report && previous.current.signature === signature) return;
		previous.current = { report, signature };
		report(result);
	}, [report, result]);
}

type Entry = { id: string; name: string };
type Publish = (workspace: WorkspaceId, rows: Entry[] | undefined) => void;
function Directory({ workspace, publish }: { workspace: WorkspaceId; publish: Publish }) {
	const sessions = useThings(workspace, { kind: AcpSessionKind });
	useEffect(() => {
		publish(
			workspace,
			sessions.kind === "loading"
				? undefined
				: sessions.kind === "ready"
					? sessions.rows.filter((row) => !row.hidden).map((row) => ({ id: row.thing, name: row.name }))
					: [],
		);
	}, [workspace, publish, sessions]);
	useEffect(() => () => publish(workspace, undefined), [workspace, publish]);
	return null;
}
const ALL = {};
export function AcpSessionSource({ workspace, report, query }: SourceProps) {
	const root = useWorkspace(PI_WORKSPACE, INFO);
	const pi = root.kind === "ready" ? root.held.data.info.workspace : PI_WORKSPACE;
	const places = useRolePlaces(pi, ALL);
	const scopes = new Set([workspace]);
	if (root.kind === "ready") {
		scopes.add(pi);
		if (places.kind === "ready")
			for (const row of places.rows) if (row.kind === Project.name) scopes.add(row.workspace);
	}
	const [directory, setDirectory] = useState(() => new Map<WorkspaceId, Entry[]>());
	const publish = useCallback<Publish>(
		(scope, rows) =>
			setDirectory((old) => {
				if (JSON.stringify(old.get(scope)) === JSON.stringify(rows)) return old;
				const next = new Map(old);
				if (rows) next.set(scope, rows);
				else next.delete(scope);
				return next;
			}),
		[],
	);
	const entries = new Map<string, Entry>();
	for (const scope of scopes) for (const row of directory.get(scope) ?? []) entries.set(row.id, row);
	const names = namedReferences("acp", "ACP sessions", [...entries.values()], query.replace(/^acp:/i, ""));
	useReferenceReport(report, {
		loading: [...scopes].some((scope) => !directory.has(scope)),
		items: names.map((item) => ({
			...item,
			alias: query.toLowerCase().startsWith("acp:") ? `acp:${item.alias}` : item.alias,
		})),
	});
	return (
		<>
			{[...scopes].map((scope) => (
				<Directory key={scope} workspace={scope} publish={publish} />
			))}
		</>
	);
}

export function AcpModelSource({ report }: SourceProps) {
	const root = useWorkspace(PI_WORKSPACE, INFO);
	const { providers, watch } = useAcpProviders(root.kind === "ready" ? root.held.data.info.workspace : PI_WORKSPACE);
	const items: ContextItem[] = [];
	for (const provider of providers) {
		if (!provider.ready) continue;
		for (const model of provider.models) {
			const thinking = model.thoughtLevels?.length ? ` · Thinking: ${model.thoughtLevels.join(", ")}` : "";
			const name = model.name || model.id;
			const source = `${provider.name} (${provider.providerId})`;
			items.push({
				id: JSON.stringify([provider.providerId, model.id]),
				label: name,
				hint: `${source} · ${model.id}${thinking}`,
				text: `ACP model: ${name === model.id ? model.id : `${name} (${model.id})`} · Provider: ${source}${thinking}`,
			});
			if (items.length === LIMIT) break;
		}
		if (items.length === LIMIT) break;
	}
	useReferenceReport(report, { items, loading: root.kind === "loading" });
	return <>{watch}</>;
}
