import assert from "node:assert/strict";
import { it } from "node:test";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { debit, issue } from "../access.ts";
import { cleanupPlan, type Lease, placement } from "../placement.ts";
import { choose, effort, validatePolicy } from "../policy.ts";
import { parsePlan } from "../round.ts";
import type { Profile, Space, Thread } from "../spaces.ts";

const lead: Profile = { alias: "neon", provider: "acp:agy", model: "neon", levels: ["medium", "high"], role: "lead" };
const build: Profile = {
	alias: "ds",
	provider: "one",
	model: "deepseek",
	levels: ["medium", "high", "xhigh"],
	role: "build",
};
const review: Profile = {
	alias: "senior",
	provider: "two",
	model: "gpt-6.3-astra",
	levels: ["medium", "high", "xhigh"],
	role: "review",
};
function space(count: number): Space {
	const t: Thread = {
		key: "lead",
		target: "lead",
		workspace: "global",
		at: 1,
		title: "example",
		role: "lead",
		kind: "acp",
		level: "medium",
		alias: "neon",
		archived: false,
		phase: "idle",
	};
	return {
		key: "test",
		archived: false,
		policy: {
			name: "test",
			workspace: "global" as WorkspaceId,
			folder: "/sandbox",
			goal: "",
			profiles: [lead, build, review, { ...build, alias: "alt", provider: "three" }],
			limit: 15,
		},
		threads: [
			t,
			...Array.from(
				{ length: count },
				(_, i): Thread => ({
					...t,
					key: String(i),
					role: "build",
					phase: i % 2 ? "starting" : "active",
					alias: "ds",
				}),
			),
		],
	};
}
it("counts 15 concurrent assignments across spaces but not historical conversations", () => {
	const first = space(8),
		second = space(7);
	const board = { spaces: [first, second] };
	assert.throws(() => choose(board, first, "build", ""), /slots/);
	const history = space(400);
	const idle = { ...history, threads: history.threads.map((t) => ({ ...t, phase: "idle" as const })) };
	assert.equal(choose({ spaces: [idle, second] }, idle, "build", "").alias, "alt");
	assert.equal(choose({ spaces: [idle] }, idle, "build", "ds").alias, "ds");
	assert.throws(() => choose({ spaces: [idle] }, idle, "build", "senior"));
});
it("rejects senior implementation, honors restricted effort and has no low fallback", () => {
	const p = space(0).policy;
	validatePolicy(p);
	assert.throws(() => validatePolicy({ ...p, profiles: [lead, { ...review, role: "build" }] }), /Senior/);
	assert.equal(effort(lead, false), "medium");
	assert.equal(effort(review, true), "xhigh");
	assert.equal(effort(build, false), "high");
	assert.equal(effort({ ...build, levels: ["medium"] }, false), undefined);
});
it("prefers shared worktrees but will not schedule privileged tasks on a shared machine", () => {
	const job = { execution: true, privileged: false, conflicts: false, sharedFull: false };
	const pool = { shared: true, canProvision: true };
	assert.equal(placement(job, pool), "shared");
	assert.equal(placement({ ...job, execution: false }, pool), "none");
	assert.equal(placement({ ...job, privileged: true }, pool), "dedicated");
	assert.equal(placement({ ...job, conflicts: true }, { ...pool, canProvision: false }), "wait");
});
it("never recommends deleting an unowned, pinned, active or unverified VM", () => {
	const vm: Lease = {
		owned: true,
		pinned: false,
		workers: 0,
		previewUntil: 0,
		expires: 99,
		idleSince: 1,
		preservation: "verified",
		dedicated: true,
		released: true,
	};
	assert.equal(cleanupPlan(vm, 100), "eligible");
	for (const patch of [{ workers: 1 }, { previewUntil: 200 }, { pinned: true }, { owned: false }])
		assert.equal(cleanupPlan({ ...vm, ...patch }, 100), "retain");
	assert.equal(cleanupPlan({ ...vm, preservation: "dirty" }, 100), "recover");
	assert.equal(cleanupPlan({ ...vm, preservation: "unknown" }, 100), "recover");
});

it("refuses stale, duplicate, unauthorized or executable Lead output before running a worker", () => {
	const job = { lens: "design", complex: true };
	const plan = (jobs: unknown[]) => JSON.stringify({ nonce: "new", jobs });
	assert.deepEqual(parsePlan(plan([job]), "new", 1, false, true), [job]);
	assert.throws(() => parsePlan(plan([job]), "old", 1, false, true));
	for (const jobs of [
		[job, job],
		[{ ...job, lens: "review" }],
		[{ ...job, prompt: "run me" }],
		[{ ...job, lens: "constructor" }],
		[{ ...job, complex: "false" }],
	])
		assert.throws(() => parsePlan(plan(jobs), "new", 2, false, true));
});

it("rejects expired, replaced or exhausted grants, unsafe snapshot paths and development outside scope", () => {
	const g = issue("a", { minutes: 1, jobs: 1 }, 100);
	assert.throws(() => debit(g, "a", 60100));
	assert.throws(() => debit(g, "other", 100));
	assert.throws(() => debit(debit(g, "a", 100), "a", 101));
	for (const repo of ["../repo", "/repo/../foo", "/a;id", "/repo/."])
		assert.throws(() => issue("a", { minutes: 1, jobs: 3, vm: { snapshot: "snap_a", boxes: 1, repo } }, 10));
	const plan = JSON.stringify({ nonce: "a", jobs: [{ lens: "implement", complex: false }] });
	assert.throws(() => parsePlan(plan, "a", 2, false, true));
	assert.equal(parsePlan(plan, "a", 2, false, true, true).length, 1);
});
