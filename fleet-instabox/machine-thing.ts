// Server-side `thingServer` registrations for `InstaboxMachineKind` & `InstaboxControllerKind`,
// plus the owner-only `InstaboxController` remote.

import type { FacetHost, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { admitOwner, thingServer } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, machineGone, machineStatus } from "@earendil-works/pi-roam/v1/server/environments";
import { controllerViewOf, InstaboxAccess, requireOwner, requireOwnerOrExclusiveOwnerAgent } from "./access.ts";
import { InstaboxControllerKind, InstaboxMachineKind } from "./contract.ts";
import { InstaboxController } from "./own.ts";
import { asCleanupStatus, asCloudState, InstaboxStore } from "./store.ts";
import { prepareThread } from "./thread.server.ts";

/** Serves `InstaboxMachineKind`, `InstaboxControllerKind`, and `InstaboxController` on `host`. */
export function serveInstaboxThings(host: FacetHost<PiRoamPrincipal>): void {
	// Seeded singleton controller thing anchoring Secrets vault binding and Settings UI.
	thingServer(host, InstaboxControllerKind, {
		implement: () => ({}),
	});

	// Owner-only fleet controller configuration remote (`admitOwner`).
	host.serve(
		InstaboxController,
		(_params, _principal, _admitted, self) => {
			const store = self.get(InstaboxStore, {});
			const access = self.get(InstaboxAccess, {});
			return {
				config: self.derive([store.controller], ([cfg]) => controllerViewOf(cfg)),
				configure: (patch, ctx) => access.configure({ patch }, ctx),
				setApiKey: ({ apiKey }, ctx) => access.setApiKey({ apiKey }, ctx),
				clearApiKey: (ctx) => access.clearApiKey(ctx),
				checkCliAuth: (ctx) => access.checkCliAuth(ctx),
				journalForMachine: ({ cloudMachineId }, ctx) => access.journalForMachine({ cloudMachineId }, ctx),
			};
		},
		{ admit: admitOwner },
	);

	// Execution machine thing kind (`implements: Machine`).
	thingServer(host, InstaboxMachineKind, {
		policy: { restrict: {} },
		implement: ({ thing, workspace, caller, self }) => {
			const connections = self.registry(MachineConnections);
			const store = self.get(InstaboxStore, {});
			const access = self.get(InstaboxAccess, {});
			const row = store.machines.at(thing);
			const problem = access.problems.at(thing);
			const keeperStatus = machineStatus(self, thing);

			return {
				// Plain `Machine.status`: reflects durable cloudState passively WITHOUT ever dialing or waking!
				status: self.derive([row, keeperStatus], ([stored, ks]) =>
					stored.cloudState === "running" && !stored.orphaned ? ks : "unavailable",
				),
				cloudState: () => self.derive([row], ([stored]) => asCloudState(stored.cloudState)),
				machineId: () => self.derive([row], ([stored]) => stored.cloudMachineId),
				machineName: () => self.derive([row], ([stored]) => stored.machineName),
				snapshotId: () => self.derive([row], ([stored]) => stored.snapshotId),
				template: () => self.derive([row], ([stored]) => stored.template),
				autoSuspendSeconds: () => self.derive([row], ([stored]) => stored.autoSuspendSeconds),
				workspaceDir: () => self.derive([row], ([stored]) => stored.workspaceDir),
				boundSessionId: () => self.derive([row], ([stored]) => stored.boundSessionId),
				activeLeaseCount: () => self.derive([row], ([stored]) => stored.activeLeaseCount),
				settledAt: () => self.derive([row], ([stored]) => stored.settledAt),
				deleteEligibleAt: () => self.derive([row], ([stored]) => stored.deleteEligibleAt),
				quarantineReason: () => self.derive([row], ([stored]) => stored.quarantineReason),
				cleanupStatus: () => self.derive([row], ([stored]) => asCleanupStatus(stored.cleanupStatus)),
				generation: () => self.derive([row], ([stored]) => stored.generation),
				problem: () => self.derive([problem], ([last]) => last.problem),

				// Owner-only mutating lifecycle methods (never accessible to non-owners or agents with `work`!).
				prepareThread: async (input, ctx) => {
					await requireOwner(caller, ctx);
					return prepareThread(ctx, connections.value, caller, workspace, thing, input);
				},
				wake: async (ctx) => {
					await requireOwner(caller, ctx);
					return access.wake({ machine: thing }, ctx);
				},
				pause: async (ctx) => {
					await requireOwner(caller, ctx);
					return access.pause({ machine: thing }, ctx);
				},
				refresh: async (ctx) => {
					await requireOwner(caller, ctx);
					return access.refresh({ machine: thing }, ctx);
				},
				bindSession: async ({ sessionId }, ctx) => {
					await requireOwner(caller, ctx);
					return access.bindSession({ machine: thing, sessionId }, ctx);
				},
				settle: async (args, ctx) => {
					await requireOwner(caller, ctx);
					return access.settle(
						{
							machine: thing,
							...(args.gracePeriodMs !== undefined ? { gracePeriodMs: args.gracePeriodMs } : {}),
						},
						ctx,
					);
				},
				reopen: async (ctx) => {
					await requireOwner(caller, ctx);
					return access.reopen({ machine: thing }, ctx);
				},
				verifyCleanup: async (ctx) => {
					await requireOwner(caller, ctx);
					return access.verifyCleanup({ machine: thing }, ctx);
				},
				requestDelete: async (args, ctx) => {
					await requireOwner(caller, ctx);
					return access.requestDelete(
						{
							machine: thing,
							...(args.confirmMachineId !== undefined ? { confirmMachineId: args.confirmMachineId } : {}),
						},
						ctx,
					);
				},
			};
		},
		making: async ({ thing, input, by }, ctx) => {
			// Enforce owner-only (or exclusive owner session agent) creation.
			if (by.kind === "person" || by.kind === "agent") {
				await requireOwnerOrExclusiveOwnerAgent(by, ctx);
			}
			const access = await ctx.get(InstaboxAccess, {});
			await access.create({ machine: thing, input }, ctx);
		},
		deleted: async (thing, ctx) => {
			// Close keeper connection and mark orphaned in SQLite deletion journal; NEVER cascade to cloud DELETE!
			await machineGone(thing, ctx);
			const access = await ctx.get(InstaboxAccess, {});
			await access.handleDeleted({ machine: thing }, ctx);
		},
	});
}
