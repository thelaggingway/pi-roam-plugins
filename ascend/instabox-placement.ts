import type { Context } from "@earendil-works/pi-roam/v1";
import type { InstaboxMachineId } from "../fleet-instabox/contract.ts";
import type { FleetBox } from "./fleet-status.tsx";

export type Placement = { readonly shared: boolean; readonly repo: string };

export function boxProblem(
	box: Pick<FleetBox, "boundSessionId" | "cloudState" | "canPrepare"> | undefined,
	shared: boolean,
) {
	if (!box?.canPrepare) return "VM unavailable or access revoked";
	if (box.boundSessionId !== (shared ? "*" : "")) return "VM already bound or sharing mode changed";
	if (!["running", "suspended", "stopped"].includes(box.cloudState)) return `VM unavailable (${box.cloudState})`;
	return undefined;
}

/** Catch malformed drafts before provisioning. Fleet still validates the actual repository. */
export function validRepo(repo: string, workspaceDir: string) {
	const root = workspaceDir.replace(/\/+$/, "");
	const path = repo.trim().replace(/\/+$/, "");
	return (
		path.startsWith("/") &&
		path.length <= 4096 &&
		(path === root || path.startsWith(`${root}/`)) &&
		!/\p{Cc}/u.test(path) &&
		path
			.slice(1)
			.split("/")
			.every((part) => part && ![".", "..", ".git"].includes(part))
	);
}

/** The machine, not the draft or fleet cache, decides the only permissible session folder. */
export async function privatePlacement(
	machine: InstaboxMachineId,
	placement: Placement,
	prepare: ((input: Placement, ctx: Context) => Promise<string>) | undefined,
	ctx: Context,
) {
	if (!prepare) throw new Error("InstaBox preparation unavailable. Check Fleet access.");
	const folder = await prepare(placement, ctx);
	if (!folder.startsWith("/")) throw new Error("Fleet did not return an absolute VM folder.");
	return { shared: false, location: { kind: "folder", location: { machine, folder } } } as const;
}
