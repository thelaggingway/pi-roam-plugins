// Server-side `InstaboxTargets { workspace, machine }` remote for session workers.
// Admitted ONLY for a session's agent holding live `work` on this `InstaboxMachineKind` thing.
// Enforces one-session-per-box ownership binding on both passive `target()` and authorized `acquireWorkLease()`.

import {
	type Admission,
	type AdmitSelf,
	allow,
	constant,
	deny,
	type FacetHost,
	type PiRoamPrincipal,
	type Watchable,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, givesTo } from "@earendil-works/pi-roam/v1/server";
import { machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import { InstaboxAccess } from "./access.ts";
import { type InstaboxMachineId, InstaboxMachineKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { InstaboxTargets } from "./own.ts";

/** Serves `InstaboxTargets` on `host`. */
export function serveTargets(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		InstaboxTargets,
		({ machine }, principal, _admitted, self) => {
			const access = self.get(InstaboxAccess, {});
			const caller = callerOfPrincipal(principal);
			// Admission already requires `caller.kind === "agent"`, so `caller.session` is the session's immutable ID.
			const sessionId = caller.kind === "agent" ? caller.session : "";
			return {
				// STRICTLY PASSIVE: never wakes a sleeping/paused/quarantined box!
				target: (ctx) => access.preparePassive({ machine, sessionId }, ctx),
				// AUTHORIZED WAKE: verifies allowlisted VM-bound tool + single-flight wake + activity lease.
				acquireWorkLease: ({ taskId, toolName }, ctx) =>
					access.acquireWorkLease({ machine, sessionId, taskId, toolName }, ctx),
				releaseWorkLease: ({ taskId }, ctx) => access.releaseWorkLease({ machine, taskId }, ctx),
			};
		},
		{ admit: admitWorking },
	);
}

const NOT_WORKING: Admission<never> = deny(
	"fleet.instabox: not an agent with Work on this InstaBox machine here",
	messages.message("notAgent"),
);

const WORKING: Admission<Record<string, never>> = allow({});

function admitWorking(
	{ workspace, machine }: { readonly workspace: WorkspaceId; readonly machine: InstaboxMachineId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const caller = callerOfPrincipal(principal);
	if (caller.kind !== "agent") return constant(NOT_WORKING);
	const answers = givesTo(self, workspace, caller);
	return self.derive([answers], ([all]) => {
		const answer = Object.hasOwn(all, machine) ? all[machine] : undefined;
		return answer?.kind === InstaboxMachineKind.name && machineAvailable(caller, answer) ? WORKING : NOT_WORKING;
	});
}
