// Worker facet for `fleet.instabox`:
// 1. Contributes `MachineEnvs` (STRICTLY PASSIVE — never auto-wakes a paused/stopped VM on passive reads).
// 2. Contributes `HarnessPlugins` extension with:
//    - `hook(GenerationTask, { beforeRequest, afterResponse })`: auto-wakes a paused InstaBox VM in ~2s
//      the instant the user sends a message in a thread bound to that VM (zero wake on passive reads/restarts).
//    - `hook(ToolTask, { beforeTool, afterTool })`: single-flight wake + per-tool activity lease for VM tools.
//    - `fleet_instabox__*` Code Mode tools (`list_boxes`, `create_box`, `wake_box`, `pause_box`) so an
//      owner's exclusive parent thread can provision dedicated (or shared) InstaBox VMs and launch child
//      threads directly inside them via `pi__sessions__session__make`.

import {
	arr,
	BACKGROUND_CONTEXT,
	contribute,
	defineFacet,
	obj,
	opt,
	str,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	Connection,
	chord,
	connectionFetch,
	defineExtension,
	GenerationTask,
	hook,
	openProcess,
	piEnvDaemons,
	RemoteExecutionEnv,
	remoteUploadsDir,
	sshConnection,
	ToolTask,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { MachineEnvs } from "@earendil-works/pi-roam/v1/worker/environments";
import {
	answered,
	defineTool,
	HarnessPlugins,
	HeldThings,
	SessionHarness,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { InstaboxMachineId, InstaboxMachineKind } from "./contract.ts";
import {
	AgentBoxSummary,
	AgentCreateBoxInput,
	DEFAULT_VM_BOUND_TOOLS,
	InstaboxAgentFleet,
	InstaboxTargets,
	TURN_WAKE_TOOL,
} from "./own.ts";
import { instaboxPlugin } from "./plugin.ts";
import { WorkerConnections } from "./worker-connections.ts";

/** Built-in allowlist of VM-bound tools that are authorized to wake a paused InstaBox VM on execution. */
const VM_BOUND_TOOL_SET = new Set<string>(DEFAULT_VM_BOUND_TOOLS);

/** Active lease record held by this worker for a running `ToolTask` or active generation turn. */
type TrackedLease = {
	readonly workspace: WorkspaceId;
	readonly machine: InstaboxMachineId;
};

const fleetNamespace = {
	name: "fleet_instabox",
	description:
		'Manage InstaBox cloud VMs for the owner\'s exclusive sessions. Call `fleet_instabox__create_box` to spin up a fresh dedicated VM (default `universal`, or pass `shared: true` for multi-thread/worktree sharing), for shared VMs use fleet_instabox__prepare_worktree once per child on a committed VM repo, then launch a child thread on it with `pi__sessions__session__make` using `location: { kind: "folder", location: { machine, folder } }`.',
};

const fleetTools = [
	defineTool({
		name: "fleet_instabox__list_boxes",
		scope: "main",
		description:
			"List all active InstaBox VMs with their live state (running/suspended), template, folder, and dedicated/shared mode.",
		parameters: obj({}),
		structuredOutputSchema: obj({ boxes: arr(AgentBoxSummary) }),
		replay: "safe",
		execute: async (_args, _api, context) => {
			const boxes = await chord(async (ctx) => (await ctx.get(InstaboxAgentFleet, {})).listBoxes(ctx), context);
			return answered({ boxes });
		},
	}),
	defineTool({
		name: "fleet_instabox__create_box",
		scope: "main",
		description:
			"Provision a fresh InstaBox VM (defaults to `universal` template, dedicated 1-box-per-thread; pass `shared: true` to allow multiple/child threads on one box). Returns `{ machine, folder, ... }`. For shared boxes prepare a separate child folder with `fleet_instabox__prepare_worktree` before creating each session.",
		parameters: AgentCreateBoxInput,
		structuredOutputSchema: AgentBoxSummary,
		execute: async (args, _api, context) => {
			const box = await chord(async (ctx) => (await ctx.get(InstaboxAgentFleet, {})).createBox(args, ctx), context);
			return answered(box);
		},
	}),
	defineTool({
		name: "fleet_instabox__prepare_worktree",
		scope: "main",
		description:
			"Create one unique Git branch and worktree for a native Pi child on an explicitly shared VM. May wake it. Repo defaults to its configured workspace, must already contain a commit. Pass returned machine and folder to pi__sessions__session__make. Only share between trusted threads.",
		parameters: obj({ machine: InstaboxMachineId, repo: opt(str({ max: 4096 })) }),
		structuredOutputSchema: obj({ machine: InstaboxMachineId, folder: str() }),
		execute: async ({ machine, repo }, _api, context) => {
			const folder = await chord(
				async (ctx) => (await ctx.get(InstaboxAgentFleet, {})).prepareWorktree({ machine, repo: repo ?? "" }, ctx),
				context,
			);
			return answered({ machine, folder });
		},
	}),
	defineTool({
		name: "fleet_instabox__wake_box",
		scope: "main",
		description:
			"Wake a paused or stopped InstaBox VM and reconnect it so threads or child sessions can use it immediately.",
		parameters: obj({ machine: InstaboxMachineId }),
		structuredOutputSchema: AgentBoxSummary,
		execute: async ({ machine }, _api, context) => {
			const box = await chord(
				async (ctx) => (await ctx.get(InstaboxAgentFleet, {})).wakeBox({ machine }, ctx),
				context,
			);
			return answered(box);
		},
	}),
	defineTool({
		name: "fleet_instabox__pause_box",
		scope: "main",
		description:
			"Suspend a running InstaBox VM to save resources (keeps memory/state; wakes automatically on next message).",
		parameters: obj({ machine: InstaboxMachineId }),
		structuredOutputSchema: AgentBoxSummary,
		execute: async ({ machine }, _api, context) => {
			const box = await chord(
				async (ctx) => (await ctx.get(InstaboxAgentFleet, {})).pauseBox({ machine }, ctx),
				context,
			);
			return answered(box);
		},
	}),
];

export default defineFacet((host, self) => {
	thingHarness(self, InstaboxMachineKind);

	contribute(host, instaboxPlugin.id("envs"), (part) => {
		// Environment lookups can come from passive MCP discovery, outside a Durable harness call.
		// Use this session worker's own host; InstaboxTargets still checks live Work and binding.
		const runtime = part.registry(WorkerRuntime);
		const connections = part.open(
			async () =>
				new WorkerConnections({
					lookup: (machine, workspace, context) =>
						runtime.value.host.root(
							async (ctx) => (await ctx.get(InstaboxTargets, { workspace, machine })).target(ctx),
							context,
						),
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
		const worker = part.registry(WorkerRuntime);
		const leasesByTask = new Map<string, TrackedLease>();

		const resolveHeldInstabox = async (
			conversationId: Parameters<typeof conversationKey>[0],
			context: Parameters<typeof chord>[1],
		): Promise<{ readonly machine: InstaboxMachineId; readonly workspace: WorkspaceId } | undefined> => {
			const harness = sessionHarness.value;
			const holding = heldThings.value;
			if (harness === undefined || holding === undefined || holding === null) return undefined;

			const location = await harness.location(conversationKey(conversationId), context);
			if (location === undefined) return undefined;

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
			return { machine: heldMachine.thing as InstaboxMachineId, workspace: heldMachine.workspace };
		};

		const releaseLease = async (taskId: string, context: Parameters<typeof chord>[1]) => {
			const tracked = leasesByTask.get(taskId);
			if (tracked === undefined) return;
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
		};

		// Best-effort cleanup of any in-flight leases if the worker shuts down mid-tool.
		part.open(
			async () => leasesByTask,
			(active) => {
				const snapshot = [...active.entries()];
				active.clear();
				for (const [taskId, tracked] of snapshot) {
					void worker.value.host
						.root(
							async (ctx) =>
								(
									await ctx.get(InstaboxTargets, { workspace: tracked.workspace, machine: tracked.machine })
								).releaseWorkLease({ taskId }, ctx),
							BACKGROUND_CONTEXT,
						)
						.catch(() => {});
				}
			},
		);

		const extension = defineExtension({
			name: instaboxPlugin.name,
			namespaces: [fleetNamespace],
			tools: fleetTools,
			hooks: [
				// Wake a paused InstaBox VM automatically when the user submits a message in this thread!
				hook(GenerationTask, {
					beforeRequest: async (_request, api, context) => {
						const target = await resolveHeldInstabox(api.conversationId, context);
						if (target === undefined) return undefined;
						const turnTaskId = `turn:${api.conversationId}`;
						try {
							await chord(
								async (ctx) =>
									(
										await ctx.get(InstaboxTargets, { workspace: target.workspace, machine: target.machine })
									).acquireWorkLease({ taskId: turnTaskId, toolName: TURN_WAKE_TOOL }, ctx),
								context,
							);
							leasesByTask.set(turnTaskId, target);
						} catch {
							// If wake fails here, ToolTask.beforeTool will surface the clear block message on any VM tool call.
						}
						return undefined;
					},
					afterResponse: async (_message, api, context) => {
						await releaseLease(`turn:${api.conversationId}`, context);
					},
				}),
				hook(ToolTask, {
					beforeTool: async (call, api, context) => {
						// Only allowlisted VM-bound tools may wake a paused InstaBox VM!
						if (!VM_BOUND_TOOL_SET.has(call.name)) return undefined;

						const target = await resolveHeldInstabox(api.conversationId, context);
						if (target === undefined) return undefined;
						const taskId = String(api.taskId);

						try {
							await chord(
								async (ctx) =>
									(
										await ctx.get(InstaboxTargets, { workspace: target.workspace, machine: target.machine })
									).acquireWorkLease({ taskId, toolName: call.name }, ctx),
								context,
							);
							leasesByTask.set(taskId, target);
							return undefined;
						} catch (error) {
							const reason = error instanceof Error ? error.message : String(error);
							return { block: `InstaBox machine could not be prepared for ${call.name}: ${reason}` };
						}
					},

					afterTool: async (_call, result, api, context) => {
						await releaseLease(String(api.taskId), context);
						return result;
					},
				}),
			],
		});

		part.contribute(HarnessPlugins, [extension]);
	});
});
