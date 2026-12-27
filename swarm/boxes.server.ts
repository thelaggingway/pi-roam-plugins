import {
	type Ctx,
	type FolderPath,
	invalid,
	type PiRoamPrincipal,
	type ThingId,
	uuidv7,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, Things } from "@earendil-works/pi-roam/v1/server";
import {
	type MachineKeep,
	machineAnswer,
	machineAvailable,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { requireOwner } from "../fleet-instabox/access.ts";
import { InstaboxMachineKind } from "../fleet-instabox/contract.ts";
import { SHARED_MULTI_SESSION } from "../fleet-instabox/own.ts";
import type { Box, VmPlan } from "./access.ts";
import { placement } from "./placement.ts";
import { occupying } from "./policy.ts";
import type { Space, Thread } from "./spaces.ts";

type Context = Ctx<PiRoamPrincipal>;
function fail(message: string): never {
	throw invalid("args", message);
}
async function machine(ctx: Context, workspace: WorkspaceId, b: Box) {
	const ref = await ctx.get(InstaboxMachineKind.contract, { workspace, thing: b.thing as ThingId });
	if (
		!b.cloud ||
		ref.machineId?.value !== b.cloud ||
		ref.machineName?.value !== b.label ||
		ref.cleanupStatus?.value === "deleted"
	) {
		ref.release();
		fail("Fleet identity changed. Inspect the VM in Fleet.");
	}
	return ref;
}
async function provision(
	ctx: Context,
	s: Space,
	plan: VmPlan,
	grant: string,
	dedicated: boolean,
	check: () => void,
	record: (box: Box) => Promise<void>,
) {
	const label = `sw-${uuidv7().replaceAll("-", "").slice(-16)}`;
	const ws = await ctx.get(Workspace, { workspace: s.policy.workspace });
	try {
		if (!ws.makeThing) fail("No permission to create a VM here.");
		// Reserve before the paid call. A lost response must not allow a duplicate provision.
		const pending = { label, thing: "", cloud: "", dedicated, grant, created: Date.now() };
		await record(pending);
		check();
		const made = await ws.makeThing(
			{
				kind: InstaboxMachineKind.name,
				name: label,
				input: {
					mode: "provision",
					snapshotId: plan.snapshot,
					machineName: label,
					workspaceDir: plan.repo,
					...(dedicated ? {} : { boundSessionId: SHARED_MULTI_SESSION }),
					vcpus: 4,
					memMiB: 8192,
					autoSuspendSeconds: 600,
				},
			},
			ctx,
		);
		const ref = await ctx.get(InstaboxMachineKind.contract, { workspace: s.policy.workspace, thing: made.thing });
		try {
			const cloud = ref.machineId?.value;
			if (!cloud) fail("No immutable cloud ID returned. Check Fleet before retrying.");
			return { ...pending, thing: made.thing, cloud };
		} finally {
			ref.release();
		}
	} finally {
		ws.release();
	}
}
// The caller serializes allocations; no caller-supplied machine, command, branch or checkout destination.
export async function checkout(
	ctx: Context,
	keep: MachineKeep | undefined,
	s: Space,
	t: Thread,
	isolated: boolean,
	check: () => void,
	record: (box: Box) => Promise<void>,
) {
	const permit = s.permit,
		plan = permit?.scope.vm;
	if (!permit || !plan || !keep || ctx.principal?.kind !== "person" || t.kind !== "pi" || t.role !== "build")
		fail("A VM-enabled native execution profile is required.");
	const caller = callerOfPrincipal(ctx.principal);
	await requireOwner(caller, ctx);
	const boxes = s.boxes ?? [];
	if (boxes.some((b) => !b.cloud || !b.thing))
		fail("Unconfirmed VM allocation. Inspect Fleet before making a new space.");
	const shared = boxes.find((b) => !b.dedicated && b.grant === permit.id);
	const mode = placement(
		{ execution: true, privileged: false, conflicts: isolated, sharedFull: false },
		{ shared: !!shared, canProvision: boxes.length < plan.boxes },
	);
	if (mode === "wait") fail("VM budget exhausted. No host fallback.");
	const b =
		mode === "shared" && shared
			? shared
			: await provision(ctx, s, plan, permit.id, mode === "dedicated", check, record);
	if (b !== shared) await record(b);
	check();
	const workspace = s.policy.workspace;
	const ref = await machine(ctx, workspace, b);
	try {
		if (
			ref.snapshotId?.value !== plan.snapshot ||
			ref.workspaceDir?.value !== plan.repo ||
			ref.boundSessionId?.value !== (b.dedicated ? "" : SHARED_MULTI_SESSION) ||
			ref.settledAt?.value !== 0 ||
			ref.autoSuspendSeconds?.value !== 600
		)
			fail("VM configuration changed. Refusing checkout.");
		if (ref.refresh) {
			check();
			await ref.refresh(ctx).catch(() => {});
		}
		if (ref.cloudState?.value !== "running") {
			if (!ref.wake) fail("No permission to wake this VM.");
			check();
			await ref.wake(ctx);
		}
		const things = await ctx.get(Things, {});
		try {
			const id = b.thing as ThingId;
			if (!machineAvailable(caller, await machineAnswer(things, workspace, id, caller, ctx)))
				fail("No permission to use this VM.");
			const host = await reachMachine(things, keep, workspace, id, ctx);
			if (!host) fail("Fleet environment unavailable.");
			const branch = `swarm/${t.key}`;
			const folder = `${plan.repo}-swarm-${t.key}` as FolderPath;
			check();
			const result = await host.env.exec(
				["git", "-c", "core.hooksPath=/dev/null", "worktree", "add", "-b", branch, folder, "HEAD"],
				{ cwd: plan.repo, onOutput: () => {} },
				ctx,
			);
			if (!result.ok || result.value.exitCode !== 0)
				fail("Could not create an independent worktree. Inspect the snapshot and Fleet before retrying.");
			return { box: b.thing, worktree: folder };
		} finally {
			things.release();
		}
	} finally {
		ref.release();
	}
}
// Suspension is reversible. Never remove a checkout or force Fleet to arm deletion.
export async function park(ctx: Context, s: Space, b: Box) {
	if (ctx.principal?.kind !== "person") fail("Owner required.");
	await requireOwner(callerOfPrincipal(ctx.principal), ctx);
	if (
		!s.boxes?.some((v) => v.cloud === b.cloud && v.thing === b.thing) ||
		s.threads.some((t) => t.box === b.thing && occupying(t))
	)
		fail("Workers may still be using this VM.");
	const ref = await machine(ctx, s.policy.workspace, b);
	try {
		if (
			!ref.pause ||
			ref.activeLeaseCount?.value !== 0 ||
			ref.settledAt?.value !== 0 ||
			(!s.threads.some((t) => t.box === b.thing && t.target === ref.boundSessionId?.value) &&
				ref.boundSessionId?.value !== SHARED_MULTI_SESSION)
		)
			fail("VM busy or binding changed.");
		if (ref.cloudState?.value === "running") await ref.pause(ctx);
	} finally {
		ref.release();
	}
}
