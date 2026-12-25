import { bool, int, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
// The editable request contains no grant ID, expiry timestamp, host command or target machine ID.
export const VmPlan = obj({
	snapshot: str({ min: 1, max: 160, pattern: "^snap[_-][a-zA-Z0-9_-]+$" }),
	repo: str({ min: 2, max: 512 }),
	boxes: int({ min: 1, max: 3 }),
});
export type VmPlan = Static<typeof VmPlan>;
export const Scope = obj({ minutes: int({ min: 1, max: 1440 }), jobs: int({ min: 1, max: 300 }), vm: opt(VmPlan) });
export type Scope = Static<typeof Scope>;
export const Permit = obj({ id: str(), until: int(), remaining: int(), scope: Scope });
export type Permit = Static<typeof Permit>;
export const Checkpoint = obj({
	id: str(),
	started: int(),
	status: oneOf("running", "complete", "stopped", "interrupted"),
	epoch: str(),
});
export type Checkpoint = Static<typeof Checkpoint>;
export const Box = obj({ thing: str(), cloud: str(), label: str(), grant: str(), dedicated: bool(), created: int() });
export type Box = Static<typeof Box>;
export function issue(id: string, scope: Scope, now: number): Permit {
	const path = scope.vm?.repo;
	if (path && (!/^\/(?:[\w.-]+\/)*[\w.-]+$/.test(path) || path.split("/").some((s) => s === ".." || s === ".")))
		throw Error("Use an absolute repository path inside the snapshot.");
	return { id, until: now + scope.minutes * 60000, scope, remaining: scope.jobs };
}
export function valid(permit: Permit | undefined, id: string | undefined, now: number) {
	return !!permit && !!id && permit.id === id && permit.until > now;
}
export function debit(permit: Permit | undefined, id: string, now: number) {
	if (!permit || !valid(permit, id, now) || permit.remaining < 1)
		throw Error("Swarm authorization expired, revoked or spent.");
	return { ...permit, remaining: permit.remaining - 1 };
}
