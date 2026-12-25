// Planning only. Neither the Lead nor this recommendation is a deletion capability.
export function placement(
	task: { execution: boolean; privileged: boolean; conflicts: boolean; sharedFull: boolean },
	available: { shared: boolean; canProvision: boolean },
) {
	if (!task.execution) return "none";
	if (task.privileged || task.conflicts || task.sharedFull) return available.canProvision ? "dedicated" : "wait";
	return available.shared ? "shared" : available.canProvision ? "new-shared" : "wait";
}
export interface Lease {
	owned: boolean;
	pinned: boolean;
	workers: number;
	previewUntil: number;
	expires: number;
	idleSince: number;
	preservation: "unknown" | "dirty" | "verified";
	dedicated: boolean;
	released: boolean;
}
export function cleanupPlan(vm: Lease, now: number, pauseMs = 600000, deleteMs = 1800000) {
	if (
		!vm.owned ||
		vm.pinned ||
		vm.workers !== 0 ||
		!(vm.previewUntil <= now) ||
		!(vm.idleSince > 0 && vm.idleSince <= now)
	)
		return "retain";
	const idle = now - vm.idleSince;
	if ((vm.released && vm.dedicated) || vm.expires <= now || idle >= deleteMs)
		return vm.preservation === "verified" ? "eligible" : "recover";
	return idle >= pauseMs ? "pause" : "retain";
}
