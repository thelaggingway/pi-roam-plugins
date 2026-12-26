import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import type { InstaboxMachineId } from "../../fleet-instabox/contract.ts";
import { boxProblem, privatePlacement, validRepo } from "../instabox-placement.ts";

const machine = "vm" as InstaboxMachineId;
const dedicated = { shared: false, repo: "" };
const shared = { shared: true, repo: "/data/workspace" };

test("VM launch blocks stale, revoked, bound, quarantined and changed targets, but allows paused boxes", () => {
	const paused = { boundSessionId: "", cloudState: "suspended", canPrepare: true } as const;
	assert.equal(boxProblem(paused, false), undefined);
	assert.equal(boxProblem({ ...paused, boundSessionId: "*" }, true), undefined);
	assert.ok(boxProblem(undefined, false));
	assert.ok(boxProblem({ ...paused, canPrepare: false }, false));
	assert.ok(boxProblem({ ...paused, boundSessionId: "another-session" }, false));
	assert.ok(boxProblem({ ...paused, cloudState: "quarantined" }, false));
	assert.ok(boxProblem({ ...paused, boundSessionId: "*" }, false));
	assert.ok(boxProblem(paused, true));
});

test("both VM modes use only the prepared folder and always create private sessions", async () => {
	for (const placement of [dedicated, shared]) {
		const folder = placement.shared ? "/data/worktrees/unique" : "/custom/dir";
		let calls = 0;
		const input = await privatePlacement(
			machine,
			placement,
			async (args, context) => {
				calls++;
				assert.deepEqual(args, placement);
				assert.equal(context, ctx);
				return folder;
			},
			ctx,
		);
		assert.equal(calls, 1);
		assert.deepEqual(input, { shared: false, location: { kind: "folder", location: { machine, folder } } });
	}
});

test("missing capability, revoked permission and invalid preparation results never yield a fallback", async () => {
	await assert.rejects(privatePlacement(machine, dedicated, undefined, ctx), /unavailable/);
	await assert.rejects(
		privatePlacement(
			machine,
			shared,
			async () => {
				throw new Error("denied");
			},
			ctx,
		),
		/denied/,
	);
	await assert.rejects(
		privatePlacement(machine, shared, async () => "relative", ctx),
		/absolute/,
	);
});

test("reject invalid shared VM repository drafts before provisioning", () => {
	for (const repo of ["", "relative", "/data/workspace2", "/data/workspace/../escape", "/data/workspace/.git"]) {
		assert.equal(validRepo(repo, shared.repo), false);
	}
	assert.ok(validRepo(shared.repo, shared.repo));
	assert.ok(validRepo("/custom/root/repo", "/custom/root/"));
});
