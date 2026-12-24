import { PI_WORKSPACE, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { type AcpProviderId, type AcpProviderInfo, AcpProviderKind } from "../acp/contract.ts";
import type { AcpBridgeProvider } from "./acp-bridge.ts";

const PROVIDER_READ = ["info"] as const;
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
			const levels = info?.configOptions
				.find((c) => [c.id, c.category].some((k) => k === "thought_level" || k === "thinking"))
				?.choices.map((c) => c.value);
			const auth = info?.auth.status ?? "unknown";
			return {
				providerId: row.thing as AcpProviderId,
				name: row.name,
				harness: info?.harness ?? "custom",
				ready: auth === "authenticated",
				statusLabel: auth === "authenticated" ? "Ready" : auth === "unknown" ? "Not probed" : auth,
				models:
					info?.models.map((model) =>
						model.thoughtLevels || !levels?.length ? model : { ...model, thoughtLevels: levels },
					) ?? [],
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
		onReport(thing, info);
		return () => onReport(thing, undefined);
	}, [thing, info, onReport]);
	return null;
});
