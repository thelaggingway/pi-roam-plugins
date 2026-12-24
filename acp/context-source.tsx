import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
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

export function AcpSessionSource({ workspace, report, query }: SourceProps) {
	const sessions = useThings(workspace, { kind: AcpSessionKind });
	const rows = sessions.kind === "ready" ? sessions.rows : [];
	useReferenceReport(report, {
		loading: sessions.kind === "loading",
		items: namedReferences(
			"acp",
			"ACP sessions",
			rows.filter((row) => !row.hidden).map((row) => ({ id: row.thing, name: row.name })),
			query,
		),
	});
	return null;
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
