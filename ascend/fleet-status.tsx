// Live Fleet InstaBox VM status for Ascend's footer chip and VM-only session filter.
// Gracefully returns empty state when `fleet.instabox` is off or no VMs are registered.

import { PI_WORKSPACE, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
	type CloudState,
	InstaboxControllerKind,
	type InstaboxMachineId,
	InstaboxMachineKind,
} from "../fleet-instabox/contract.ts";

export type FleetStatus = {
	readonly total: number;
	readonly ready: number;
	readonly running: number;
	readonly machineIds: ReadonlySet<string>;
	readonly controllerId: ThingId | undefined;
	readonly watch: readonly React.JSX.Element[] | null;
};

type MachineSummary = {
	readonly status: string;
	readonly cloudState: CloudState | undefined;
};

const MACHINE_READ = ["status", "cloudState"] as const;

export function useFleetStatus(pi: WorkspaceId): FleetStatus {
	const machines = useThings(pi, { kind: InstaboxMachineKind });
	const controllers = useThings(pi, { kind: InstaboxControllerKind });
	const rows = machines.kind === "ready" ? machines.rows : [];
	const controllerId = controllers.kind === "ready" ? controllers.rows[0]?.thing : undefined;
	const [states, setStates] = useState<ReadonlyMap<string, MachineSummary>>(() => new Map());

	const report = useCallback((id: string, summary: MachineSummary) => {
		setStates((current) => {
			const prev = current.get(id);
			if (prev?.status === summary.status && prev?.cloudState === summary.cloudState) return current;
			const copy = new Map(current);
			copy.set(id, summary);
			return copy;
		});
	}, []);

	const machineIds = useMemo(() => new Set(rows.map((row) => row.thing as string)), [rows]);

	const { ready, running } = useMemo(() => {
		let readyCount = 0;
		let runningCount = 0;
		for (const row of rows) {
			const info = states.get(row.thing);
			if (info?.status === "ready") readyCount++;
			if (info?.cloudState === "running") runningCount++;
		}
		return { ready: readyCount, running: runningCount };
	}, [rows, states]);

	const watch = useMemo(
		() =>
			pi === PI_WORKSPACE
				? null
				: rows.map((row) => (
						<WatchFleetMachine key={row.thing} onReport={report} thing={row.thing} workspace={pi} />
					)),
		[pi, rows, report],
	);

	return {
		total: rows.length,
		ready,
		running,
		machineIds,
		controllerId,
		watch,
	};
}

const WatchFleetMachine = memo(function WatchFleetMachine({
	workspace,
	thing,
	onReport,
}: {
	readonly workspace: WorkspaceId;
	readonly thing: ThingId;
	readonly onReport: (id: string, summary: MachineSummary) => void;
}) {
	const hold = useThing(InstaboxMachineKind, workspace, thing as InstaboxMachineId, MACHINE_READ);
	const status = hold.kind === "ready" ? hold.held.data.status : undefined;
	const cloudState = hold.kind === "ready" ? (hold.held.data as { cloudState?: CloudState }).cloudState : undefined;
	useEffect(() => {
		if (status === undefined) return;
		onReport(thing, { status, cloudState });
	}, [thing, status, cloudState, onReport]);
	return null;
});
