import {
	type Ctx,
	callerKeyOf,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	type ThingId,
	uuidv7,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { OwnerAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { type InstaboxMachineInput, InstaboxMachineKind } from "../fleet-instabox/contract.ts";
import { DEFAULT_TEMPLATE, InstaboxController, SHARED_MULTI_SESSION } from "../fleet-instabox/own.ts";
import type { PiPlacement } from "./contract.ts";

type Root = Ctx<PiRoamPrincipal>;
export async function checkFleetOwner(ctx: Root) {
	const person = ctx.principal;
	if (person?.kind !== "person" || !person.signIn)
		throw forbidden("Sign in as the Pi owner to place a thread on Fleet.");
	const access = await ctx.get(OwnerAccess, { callerKey: callerKeyOf({ kind: "person", person: person.person }) });
	try {
		if (!access.owner.value) throw forbidden("Only the Pi owner can place threads on Fleet.");
	} finally {
		access.release();
	}
}

export async function preparePlacement(ctx: Root, placement: PiPlacement, check: () => void) {
	const shared = placement.mode !== "new";
	const repo = shared ? placement.repo : "";
	if (shared && (!repo.startsWith("/") || repo !== repo.trim() || /[\r\n\0]/u.test(repo)))
		throw invalid("args", "Review an absolute Git repository path on the VM.");
	await checkFleetOwner(ctx);
	const things = await ctx.get(Things, {});
	const workspace = await things.pi({}, ctx).finally(() => things.release());
	let thing: ThingId;
	if (placement.mode === "shared") {
		thing = placement.machine as ThingId;
	} else if (placement.mode === "new" || placement.mode === "new-shared") {
		const controller = await ctx.get(InstaboxController, {});
		const name = `pi-${uuidv7().slice(-12)}`;
		let input: InstaboxMachineInput;
		try {
			const config = controller.config.value;
			const snapshotId = config.defaultSnapshotId.trim();
			if (shared && !snapshotId)
				throw invalid(
					"args",
					"Set a Fleet default snapshot containing the Git repository before creating a shared VM.",
				);
			if (
				shared &&
				(!/^\/data\/workspace(?:\/|$)/.test(repo) ||
					/\p{Cc}/u.test(repo) ||
					repo
						.split("/")
						.slice(1)
						.some((part) => !part || [".", "..", ".git"].includes(part)))
			)
				throw invalid("args", "Select a Git root under /data/workspace before provisioning.");
			input = {
				mode: "provision",
				machineName: name,
				...(shared ? { boundSessionId: SHARED_MULTI_SESSION } : {}),
				workspaceDir: "/data/workspace",
				autoSuspendSeconds: config.defaultAutoSuspendSeconds,
				...(snapshotId ? { snapshotId } : { template: config.defaultTemplate.trim() || DEFAULT_TEMPLATE }),
			};
		} finally {
			controller.release();
		}
		const root = await ctx.get(Workspace, { workspace });
		try {
			if (!root.makeThing) throw forbidden("Cannot provision an InstaBox here.");
			check();
			thing = (await root.makeThing({ kind: InstaboxMachineKind.name, name, input }, ctx)).thing;
		} finally {
			root.release();
		}
	} else throw invalid("args", "Unknown placement.");
	check();
	const box = await ctx.get(InstaboxMachineKind.contract, { workspace, thing });
	try {
		if (!box.prepareThread) throw forbidden("Cannot prepare this InstaBox. Review Fleet access.");
		check();
		const folder = await box.prepareThread({ shared, repo }, ctx);
		check();
		if (!folder.startsWith("/") || /[\r\n\0]/u.test(folder))
			throw invalid("args", "Fleet returned an invalid location.");
		return { machine: thing as MachineId, folder };
	} finally {
		box.release();
	}
}
