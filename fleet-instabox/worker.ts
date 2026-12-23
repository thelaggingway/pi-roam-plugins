// Worker facet for `fleet.instabox`:
// 1. Contributes `MachineEnvs` (STRICTLY PASSIVE — never auto-wakes a paused/stopped VM).
// 2. Contributes `HarnessPlugins` extension with `hook(ToolTask, { beforeTool, afterTool })`:
//    - Checks allowlisted VM-bound tools.
//    - Verifies the conversation's location points to a held `InstaboxMachineKind` with live `work` grant.
//    - Calls server-side `InstaboxTargets.acquireWorkLease` (single-flight wake + readiness wait + activity lease).
//    - Deduplicates retries per `taskId` and releases the activity lease in `afterTool` on completion/error/abort.

import { BACKGROUND_CONTEXT, contribute, defineFacet, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	Connection,
	chord,
	connectionFetch,
	defineExtension,
	hook,
	openProcess,
	piEnvDaemons,
	RemoteExecutionEnv,
	remoteUploadsDir,
	sshConnection,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import { MachineEnvs } from "@earendil-works/pi-roam/v1/worker/environments";
import { HarnessPlugins, HeldThings, SessionHarness, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { type InstaboxMachineId, InstaboxMachineKind } from "./contract.ts";
import { DEFAULT_VM_BOUND_TOOLS, InstaboxTargets } from "./own.ts";
import { instaboxPlugin } from "./plugin.ts";
import { WorkerConnections } from "./worker-connections.ts";

/** Built-in allowlist of VM-bound tools that are authorized to wake a paused InstaBox VM on execution. */
const VM_BOUND_TOOL_SET = new Set<string>(DEFAULT_VM_BOUND_TOOLS);

/** Active lease record held by this worker for a running `ToolTask`. */
type TrackedLease = {
	readonly workspace: WorkspaceId;
	readonly machine: InstaboxMachineId;
};

export default defineFacet((host, self) => {
	thingHarness(self, InstaboxMachineKind);

	contribute(host, instaboxPlugin.id("envs"), (part) => {
		const connections = part.open(
			async () =>
				new WorkerConnections({
					lookup: (machine, workspace, context) =>
						chord(async (ctx) => (await ctx.get(InstaboxTargets, { workspace, machine })).target(ctx), context),
					Connection,
					RemoteExecutionEnv,
					openProcess,
					connectionFetch,
					sshConnecting: { sshConnection, piEnvDaemons },
				}),
			(opened) => opened.close(),
		);

		part.contribute(MachineEnvs, [
			{
				kind: InstaboxMachineKind.name,
				env: (machine, workspace, location, context) =>
					connections.value.env(machine as InstaboxMachineId, workspace, location, context),
				process: (machine, workspace, location, options, context) =>
					connections.value.process(machine as InstaboxMachineId, workspace, location, options, context),
				fetch: (machine, workspace, input, init, context) =>
					connections.value.fetch(machine as InstaboxMachineId, workspace, input, init, context),
				uploads: async (machine, workspace, context) =>
					remoteUploadsDir(await connections.value.info(machine as InstaboxMachineId, workspace, context)),
			},
		]);
	});

	contribute(host, instaboxPlugin.id("wake-hook"), (part) => {
		const sessionHarness = part.registry(SessionHarness);
		const heldThings = part.registry(HeldThings);
		const leasesByTask = new Map<string, TrackedLease>();

		// Best-effort cleanup of any in-flight leases if the worker shuts down mid-tool.
		part.open(
			async () => leasesByTask,
			(active) => {
				const snapshot = [...active.entries()];
				active.clear();
				for (const [taskId, tracked] of snapshot) {
					void chord(
						async (ctx) =>
							(
								await ctx.get(InstaboxTargets, { workspace: tracked.workspace, machine: tracked.machine })
							).releaseWorkLease({ taskId }, ctx),
						BACKGROUND_CONTEXT,
					).catch(() => {});
				}
			},
		);

		const extension = defineExtension({
			name: instaboxPlugin.name,
			hooks: [
				hook(ToolTask, {
					beforeTool: async (call, api, context) => {
						// Only allowlisted VM-bound tools may wake a paused InstaBox VM!
						if (!VM_BOUND_TOOL_SET.has(call.name)) return undefined;

						const harness = sessionHarness.value;
						const holding = heldThings.value;
						if (harness === undefined || holding === undefined || holding === null) return undefined;

						const location = await harness.location(conversationKey(api.conversationId), context);
						if (location === undefined) return undefined;

						// Find the target machine across all held slots and verify kind + live `work` grant.
						const allHeld = [...holding.things.values()].flat();
						const heldMachine = allHeld.find(
							(item) =>
								item.thing === location.machine &&
								item.kind === InstaboxMachineKind.name &&
								item.granted.has("work") &&
								item.ref.state.value.kind === "live" &&
								item.ref.granted.has("work"),
						);
						if (heldMachine === undefined) return undefined;

						const machine = heldMachine.thing as InstaboxMachineId;
						const workspace = heldMachine.workspace;
						const taskId = String(api.taskId);

						try {
							await chord(
								async (ctx) =>
									(await ctx.get(InstaboxTargets, { workspace, machine })).acquireWorkLease(
										{ taskId, toolName: call.name },
										ctx,
									),
								context,
							);
							leasesByTask.set(taskId, { workspace, machine });
							return undefined;
						} catch (error) {
							const reason = error instanceof Error ? error.message : String(error);
							return { block: `InstaBox machine could not be prepared for ${call.name}: ${reason}` };
						}
					},

					afterTool: async (_call, result, api, context) => {
						const taskId = String(api.taskId);
						const tracked = leasesByTask.get(taskId);
						if (tracked === undefined) return result;
						leasesByTask.delete(taskId);
						try {
							await chord(
								async (ctx) =>
									(
										await ctx.get(InstaboxTargets, { workspace: tracked.workspace, machine: tracked.machine })
									).releaseWorkLease({ taskId }, ctx),
								context,
							);
						} catch {
							// Best-effort release; lease TTL expires safely on the server if unreachable.
						}
						return result;
					},
				}),
			],
		});

		part.contribute(HarnessPlugins, [extension]);
	});
});
