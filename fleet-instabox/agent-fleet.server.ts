// Server-side `InstaboxAgentFleet` remote allowing an owner's exclusive single-person session
// to list, provision, wake, and pause InstaBox VMs (e.g., launching child threads each in their own box).

import { allow, constant, deny, type FacetHost, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reconnectMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { InstaboxAccess, requireOwnerOrExclusiveOwnerAgent } from "./access.ts";
import { type InstaboxMachineId, type InstaboxMachineInput, InstaboxMachineKind } from "./contract.ts";
import { type AgentBoxSummary, DEFAULT_WORKSPACE_DIR, InstaboxAgentFleet, SHARED_MULTI_SESSION } from "./own.ts";
import { asCloudState, InstaboxStore, type StoredMachineRow } from "./store.ts";
import { prepareThread } from "./thread.server.ts";

const NOT_AGENT = deny("fleet.instabox: agent fleet API is only available to session agents");

function summaryOf(row: StoredMachineRow): AgentBoxSummary {
	return {
		machine: row.thing as InstaboxMachineId,
		cloudMachineId: row.cloudMachineId,
		name: row.machineName || row.cloudMachineId || row.thing,
		cloudState: asCloudState(row.cloudState),
		template: row.template,
		folder: row.workspaceDir || DEFAULT_WORKSPACE_DIR,
		shared: row.boundSessionId === SHARED_MULTI_SESSION,
		boundSessionId: row.boundSessionId,
		activeLeaseCount: row.activeLeaseCount,
	};
}

/** Serves `InstaboxAgentFleet` on `host`. */
export function serveAgentFleet(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		InstaboxAgentFleet,
		(_params, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const connections = self.registry(MachineConnections);
			const store = self.get(InstaboxStore, {});
			const access = self.get(InstaboxAccess, {});

			return {
				prepareWorktree: async ({ machine, repo }, ctx) => {
					if (caller.kind !== "agent") throw invalid("args", "Only available to session agents.");
					return prepareThread(ctx, connections.value, caller, caller.session, machine, { shared: true, repo });
				},
				listBoxes: async (ctx) => {
					await requireOwnerOrExclusiveOwnerAgent(caller, ctx);
					const rows = await store.listMachines(ctx);
					return rows.map(summaryOf);
				},

				createBox: async (args, ctx) => {
					const ownerPerson = await requireOwnerOrExclusiveOwnerAgent(caller, ctx);
					if (ownerPerson === undefined) {
						throw invalid("args", "fleet.instabox: could not resolve owner for agent box creation");
					}
					const cfg = store.controller.value;
					const explicitSnapshot = args.snapshotId?.trim() || "";
					const explicitTemplate = args.template?.trim() || "";
					const resolvedSnapshot =
						explicitSnapshot !== ""
							? explicitSnapshot
							: explicitTemplate === "" && cfg.defaultSnapshotId.trim() !== ""
								? cfg.defaultSnapshotId.trim()
								: "";
					const template =
						resolvedSnapshot !== "" ? undefined : explicitTemplate || cfg.defaultTemplate || "universal";
					const workspaceDir = args.workspaceDir?.trim() || DEFAULT_WORKSPACE_DIR;
					const displayName =
						args.name?.trim() || (resolvedSnapshot ? "instabox-snapshot" : template) || "instabox";
					const input: InstaboxMachineInput = {
						mode: "provision",
						...(args.name?.trim() ? { machineName: args.name.trim() } : {}),
						...(resolvedSnapshot !== "" ? { snapshotId: resolvedSnapshot } : {}),
						...(template ? { template } : {}),
						...(args.vcpus !== undefined ? { vcpus: args.vcpus } : {}),
						...(args.memMiB !== undefined ? { memMiB: args.memMiB } : {}),
						...(args.autoSuspendSeconds !== undefined
							? { autoSuspendSeconds: args.autoSuspendSeconds }
							: { autoSuspendSeconds: cfg.defaultAutoSuspendSeconds }),
						workspaceDir,
						...(args.shared === true ? { boundSessionId: SHARED_MULTI_SESSION } : {}),
						...(args.labels && args.labels.length > 0 ? { labels: args.labels } : {}),
					};

					const things = await ctx.get(Things, {});
					const targetWorkspace = args.workspace ?? (await things.pi({}, ctx));
					const created = await things.make(
						{
							kind: InstaboxMachineKind.name,
							workspace: targetWorkspace,
							name: displayName,
							input,
							by: { kind: "person", person: ownerPerson },
						},
						ctx,
					);
					const machineId = created.thing as InstaboxMachineId;
					await reconnectMachine(machineId, ctx).catch(() => {});
					const row = await store.getMachine({ thing: machineId }, ctx);
					if (row === null) {
						throw invalid("args", `fleet.instabox: created box ${machineId} missing from store`);
					}
					return summaryOf(row);
				},

				wakeBox: async ({ machine }, ctx) => {
					await requireOwnerOrExclusiveOwnerAgent(caller, ctx);
					await access.wake({ machine }, ctx);
					const row = await store.getMachine({ thing: machine }, ctx);
					if (row === null) throw invalid("args", `fleet.instabox: unknown machine ${machine}`);
					return summaryOf(row);
				},

				pauseBox: async ({ machine }, ctx) => {
					await requireOwnerOrExclusiveOwnerAgent(caller, ctx);
					await access.pause({ machine }, ctx);
					const row = await store.getMachine({ thing: machine }, ctx);
					if (row === null) throw invalid("args", `fleet.instabox: unknown machine ${machine}`);
					return summaryOf(row);
				},
			};
		},
		{
			admit: (_params, principal) => constant(callerOfPrincipal(principal).kind === "agent" ? allow({}) : NOT_AGENT),
		},
	);
}
