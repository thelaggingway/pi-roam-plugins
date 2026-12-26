// Live Fleet InstaBox VM status for Ascend's footer chip, Home VM launcher, thread header pill, and VM-only filter.
// Strictly passive — never wakes suspended VMs on read!
// Gracefully returns empty state when `fleet.instabox` is off or no VMs are registered.

import { type Context, PI_WORKSPACE, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useThing, useThings, useWatch } from "@earendil-works/pi-roam/v1/web";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
	type CloudState,
	InstaboxControllerKind,
	type InstaboxMachineId,
	InstaboxMachineKind,
} from "../fleet-instabox/contract.ts";

export type FleetBox = {
	readonly id: InstaboxMachineId;
	readonly name: string;
	readonly status: string;
	readonly cloudState: CloudState;
	readonly template: string;
	readonly workspaceDir: string;
	readonly boundSessionId: string;
	readonly shared: boolean;
	readonly canPrepare: boolean;
	readonly wake: ((ctx: Context) => Promise<CloudState>) | undefined;
};

export type FleetStatus = {
	readonly total: number;
	readonly ready: number;
	readonly running: number;
	readonly machineIds: ReadonlySet<string>;
	readonly boxes: readonly FleetBox[];
	readonly controllerId: ThingId | undefined;
	readonly watch: readonly React.JSX.Element[] | null;
};

type MachineSummary = {
	readonly status: string;
	readonly cloudState: CloudState;
	readonly template: string;
	readonly workspaceDir: string;
	readonly boundSessionId: string;
	readonly canPrepare: boolean;
	readonly wake: ((ctx: Context) => Promise<CloudState>) | undefined;
};

const MACHINE_READ = ["status"] as const;

export function useFleetStatus(pi: WorkspaceId): FleetStatus {
	const machines = useThings(pi, { kind: InstaboxMachineKind });
	const controllers = useThings(pi, { kind: InstaboxControllerKind });
	const rows = machines.kind === "ready" ? machines.rows : [];
	const controllerId = controllers.kind === "ready" ? controllers.rows[0]?.thing : undefined;
	const [states, setStates] = useState<ReadonlyMap<string, MachineSummary>>(() => new Map());

	const report = useCallback((id: string, summary: MachineSummary) => {
		setStates((current) => {
			const prev = current.get(id);
			if (
				prev?.status === summary.status &&
				prev?.cloudState === summary.cloudState &&
				prev?.template === summary.template &&
				prev?.workspaceDir === summary.workspaceDir &&
				prev?.boundSessionId === summary.boundSessionId &&
				prev?.canPrepare === summary.canPrepare &&
				prev?.wake === summary.wake
			)
				return current;
			const copy = new Map(current);
			copy.set(id, summary);
			return copy;
		});
	}, []);

	const machineIds = useMemo(() => new Set(rows.map((row) => row.thing as string)), [rows]);

	const boxes = useMemo<readonly FleetBox[]>(() => {
		return rows.map((row) => {
			const info = states.get(row.thing);
			const boundSessionId = info?.boundSessionId ?? "";
			return {
				id: row.thing as InstaboxMachineId,
				name: row.name,
				status: info?.status ?? "unavailable",
				cloudState: info?.cloudState ?? "unknown",
				template: info?.template ?? "",
				workspaceDir: info?.workspaceDir || "/data/workspace",
				boundSessionId,
				shared: boundSessionId === "*",
				canPrepare: info?.canPrepare ?? false,
				wake: info?.wake,
			};
		});
	}, [rows, states]);

	const { ready, running } = useMemo(() => {
		let readyCount = 0;
		let runningCount = 0;
		for (const box of boxes) {
			if (box.status === "ready") readyCount++;
			if (box.cloudState === "running") runningCount++;
		}
		return { ready: readyCount, running: runningCount };
	}, [boxes]);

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
		boxes,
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
	const manage = hold.kind === "ready" ? hold.held.can.manage : undefined;
	const cloudState = useWatch(manage?.cloudState) ?? "unknown";
	const template = useWatch(manage?.template) ?? "";
	const workspaceDir = useWatch(manage?.workspaceDir) ?? "/data/workspace";
	const boundSessionId = useWatch(manage?.boundSessionId) ?? "";
	const wake = manage?.wake;
	const settled = useWatch(manage?.settledAt);
	const cleanup = useWatch(manage?.cleanupStatus);
	const canPrepare =
		manage?.prepareThread !== undefined && settled === 0 && (cleanup === "idle" || cleanup === "unverified");
	useEffect(() => {
		onReport(thing, {
			status: status ?? "unavailable",
			canPrepare,
			cloudState,
			template,
			workspaceDir,
			boundSessionId,
			wake,
		});
	}, [thing, status, canPrepare, cloudState, template, workspaceDir, boundSessionId, wake, onReport]);
	return null;
});
