// Server facet for `automations`:
// - Persists scheduled automations (`automations.tasks`) and execution logs (`automations.runs`).
// - Runs a 24/7 host scheduler loop (15s tick) that advances `nextRunAt` before launching so restarts never
//   double-fire, creates a real Pi Roam `SessionWorkspace` (or reuses a target session) on behalf of the owner
//   via `ServerRuntime.host.root(..., { principal })`, optionally provisions a fresh InstaBox VM per run, and
//   delivers the automation prompt via `AgentConversation.submit`.
// - Admits the Pi owner AND the owner's exclusive single-person session workers so models can create, update,
//   toggle, and trigger automations via `automations__*` tools.

import {
	type Admission,
	type Admit,
	allow,
	arr,
	BACKGROUND_CONTEXT,
	bool,
	type Context,
	type Ctx,
	callerKeyOf,
	constant,
	defineFacet,
	deny,
	EpochMs,
	epochNow,
	epochOf,
	eq,
	forbidden,
	int,
	invalid,
	json,
	method,
	NO_THING,
	obj,
	oneOf,
	opt,
	type PersonId,
	type PiRoamPrincipal,
	query,
	type SessionId,
	ShareList,
	sessionOf,
	str,
	ThingsList,
	uuidv7,
	Workspace,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { callerKey, OwnerAccess, ServerRuntime, Things, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { reconnectMachine } from "@earendil-works/pi-roam/v1/server/environments";
import {
	AgentConversation,
	type LocationChoice,
	ROOT_MAIN,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import { type InstaboxMachineInput, InstaboxMachineKind } from "../fleet-instabox/contract.ts";
import {
	AutomationCreateInput,
	AutomationRecord,
	AutomationRunRecord,
	AutomationsHub,
	type AutomationTargetConfig,
	AutomationUpdateInput,
} from "./contract.ts";
import { automationsPlugin } from "./plugin.ts";
import {
	computeNextRunAt,
	DEFAULT_PRIMARY_TZ,
	DEFAULT_SECONDARY_TZ,
	isValidTimeZone,
	parseTimeOfDay,
} from "./schedule.ts";

const SCHEDULER_TICK_MS = 15_000;

const DEFAULT_TARGET: AutomationTargetConfig = {
	mode: "location",
	workspace: "",
	machine: "",
	folder: "",
	instaboxTemplate: "",
	instaboxSnapshotId: "",
};

const TasksTable = automationsPlugin.table("tasks", {
	version: 1,
	columns: {
		id: str(),
		data: json(AutomationRecord, { version: 1 }),
	},
	key: ["id"],
});

const RunsTable = automationsPlugin.table("runs", {
	version: 1,
	columns: {
		id: str(),
		automationId: str(),
		startedAt: EpochMs,
		data: json(AutomationRunRecord, { version: 1 }),
	},
	key: ["id"],
	indexes: { by_time: ["startedAt"], by_automation: ["automationId", "startedAt"] },
});

const AutomationsStore = automationsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		tasks: arr(AutomationRecord),
		revision: int(),
		create: method(
			obj({
				input: AutomationCreateInput,
				ownerPerson: str(),
				ownerName: str(),
			}),
			AutomationRecord,
		),
		update: method(AutomationUpdateInput, AutomationRecord),
		remove: method(obj({ id: str() }), bool()),
		runNow: method(
			obj({
				id: str(),
				trigger: oneOf("schedule", "manual", "agent"),
			}),
			AutomationRunRecord,
		),
		listRuns: method(obj({ automationId: opt(str()), limit: opt(int()) }), arr(AutomationRunRecord)),
		listWorkspaces: method(obj({}), arr(obj({ id: WorkspaceId, name: str() }))),
		resolveExclusiveOwner: method(obj({ session: str() }), obj({ person: str(), name: str() })),
	},
});

async function resolveExclusiveOwnerForSession(
	session: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ readonly person: PersonId; readonly name: string }> {
	const sid = session as SessionId;
	const kindRef = await ctx.get(WorkspaceKindOf, { workspace: sid });
	try {
		if (kindRef.kind.value !== SessionWorkspace.name) {
			throw forbidden("automations: only the Pi owner's exclusive sessions may manage automations");
		}
	} finally {
		kindRef.release();
	}
	const shares = await ctx.get(ShareList, { workspace: sid, thing: NO_THING });
	try {
		const watch = await shares.list.watch(ctx);
		try {
			const others = watch.value.rows.filter(({ party }) => party.kind !== "agent" || party.session !== sid);
			const sole = others[0];
			if (
				others.length === 1 &&
				sole?.rowHere &&
				sole.party.kind === "person" &&
				sole.by.kind === "system" &&
				(sole.by.as === "maker" || (sole.owner && sole.by.as === "owner"))
			) {
				const access = await ctx.get(OwnerAccess, {
					callerKey: callerKeyOf({ kind: "person", person: sole.party.person }),
				});
				try {
					if (access.owner.value) {
						return { person: sole.party.person, name: "Owner" };
					}
				} finally {
					access.release();
				}
			}
		} finally {
			await watch.stop();
		}
	} finally {
		shares.release();
	}
	throw forbidden("automations: shared or non-owner sessions cannot manage automations");
}

function validateSchedule(schedule: AutomationRecord["schedule"]): void {
	if (schedule.type === "fixed_time" && !parseTimeOfDay(schedule.timeOfDay)) {
		throw invalid("args", `automations: invalid timeOfDay "${schedule.timeOfDay}" (expected HH:MM)`);
	}
	if (schedule.type === "interval" && (schedule.everyMinutes < 5 || schedule.everyMinutes > 43_200)) {
		throw invalid("args", "automations: interval must be between 5 and 43200 minutes");
	}
}

type HubAdmission = {
	readonly isOwner: boolean;
	readonly isWorker: boolean;
	readonly person?: PersonId;
	readonly personName?: string;
	readonly session?: SessionId;
};

const hubAccess: Admit<typeof AutomationsHub, PiRoamPrincipal> = (_params, principal, self) => {
	if (principal.kind === "server") return constant(allow({ isOwner: true, isWorker: false }));
	if (principal.kind === "worker") {
		return constant(allow({ isOwner: false, isWorker: true, session: principal.session }));
	}
	if (principal.kind === "person") {
		const access = self.get(OwnerAccess, { callerKey: callerKey(principal) });
		return self.derive(
			[access.owner],
			([isOwner]): Admission<HubAdmission> =>
				allow({
					isOwner: isOwner === true,
					isWorker: false,
					person: principal.person,
					personName: principal.name,
				}),
		);
	}
	return constant(deny("automations: unauthorized"));
};

export default defineFacet((host) => {
	host.serve(AutomationsStore, (_params, self) => {
		const tasksTable = self.table(TasksTable);
		const runsTable = self.table(RunsTable);
		const runtimeReg = self.registry(ServerRuntime);

		const tasksWatch = self.writable<readonly AutomationRecord[]>([]);
		const revision = self.writable(0);
		const inFlight = new Set<string>();
		let tickTimer: ReturnType<typeof setInterval> | undefined;

		const bump = () => revision.set(revision.value + 1);

		const reloadTasks = async (ctx: Context): Promise<AutomationRecord[]> => {
			const page = await self.tx((tx) => tx.page(tasksTable, query(TasksTable), 500), ctx);
			const sorted = page.items.map((row) => row.data).sort((a, b) => a.createdAt - b.createdAt);
			tasksWatch.set(sorted);
			bump();
			return sorted;
		};

		const saveTaskRecord = async (record: AutomationRecord, ctx: Context): Promise<AutomationRecord> => {
			await self.tx((tx) => tx.put(tasksTable, { id: record.id, data: record }), ctx);
			const next = [...tasksWatch.value.filter((t) => t.id !== record.id), record].sort(
				(a, b) => a.createdAt - b.createdAt,
			);
			tasksWatch.set(next);
			bump();
			return record;
		};

		const saveRunRecord = async (run: AutomationRunRecord, ctx: Context): Promise<AutomationRunRecord> => {
			await self.tx(
				(tx) =>
					tx.put(runsTable, {
						id: run.id,
						automationId: run.automationId,
						startedAt: run.startedAt,
						data: run,
					}),
				ctx,
			);
			bump();
			return run;
		};

		const resolveThisDevice = async (ctx: Ctx<PiRoamPrincipal>): Promise<MachineId | null> => {
			try {
				const things = await ctx.get(Things, {});
				try {
					const pi = await things.pi({}, ctx);
					const list = await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" });
					try {
						const watch = await list.list.watch(ctx);
						try {
							return (watch.value.rows[0]?.thing as MachineId | undefined) ?? null;
						} finally {
							await watch.stop();
						}
					} finally {
						list.release();
					}
				} finally {
					things.release();
				}
			} catch {
				return null;
			}
		};

		const executeAutomation = async (
			task: AutomationRecord,
			trigger: "schedule" | "manual" | "agent",
			ctx: Context,
		): Promise<AutomationRunRecord> => {
			const startedAt = epochNow();
			const runId = uuidv7();
			let spawnedSessionId = "";
			let provisionedMachineId = "";
			let errorText = "";

			try {
				const rt = runtimeReg.value;
				if (!rt) throw new Error("ServerRuntime unavailable");

				const ownerPrincipal: PiRoamPrincipal = {
					kind: "person",
					person: task.ownerPerson,
					name: task.ownerName || "Owner",
				};

				// Verify the task's creator is STILL an active Pi owner before launching under their principal.
				const stillOwner = await rt.host.root(async (checkCtx) => {
					const access = await checkCtx.get(OwnerAccess, { callerKey: callerKey(ownerPrincipal) });
					try {
						return access.owner.value === true;
					} finally {
						access.release();
					}
				}, ctx);
				if (!stillOwner) {
					throw forbidden("automations: owner access revoked for scheduled automation creator");
				}

				const result = await rt.host.root(
					async (ownerCtx) => {
						const things = await ownerCtx.get(Things, {});
						const piRoot = await things.pi({}, ownerCtx);
						const targetWorkspace = (task.target.workspace.trim() || piRoot) as WorkspaceId;

						// Resolve target location (optionally provisioning a fresh InstaBox VM per run).
						let location: LocationChoice | undefined;
						let createdMachine = "";

						if (task.target.mode === "instabox-new") {
							const snapshotId = task.target.instaboxSnapshotId.trim();
							const template = task.target.instaboxTemplate.trim();
							const folder = task.target.folder.trim() || "/workspace";
							const input: InstaboxMachineInput = {
								mode: "provision",
								machineName: `auto-${task.name
									.toLowerCase()
									.replace(/[^a-z0-9]+/g, "-")
									.slice(0, 24)}`,
								...(snapshotId ? { snapshotId } : {}),
								...(!snapshotId && template ? { template } : {}),
								workspaceDir: folder,
							};
							const madeMachine = await things.make(
								{
									kind: InstaboxMachineKind.name,
									workspace: piRoot,
									name: `Automation: ${task.name}`.slice(0, 60),
									input,
									by: { kind: "person", person: task.ownerPerson },
								},
								ownerCtx,
							);
							createdMachine = madeMachine.thing;
							await reconnectMachine(createdMachine as MachineId, ownerCtx).catch(() => {});
							location = {
								kind: "folder",
								location: {
									machine: createdMachine as MachineId,
									folder: folder as Location["folder"],
								},
							};
						} else if (task.target.machine.trim() !== "") {
							const folder = task.target.folder.trim() || "~";
							location = {
								kind: "folder",
								location: {
									machine: task.target.machine.trim() as MachineId,
									folder: folder as Location["folder"],
								},
							};
						} else if (task.target.folder.trim() !== "") {
							const localMachine = await resolveThisDevice(ownerCtx);
							if (localMachine) {
								location = {
									kind: "folder",
									location: {
										machine: localMachine,
										folder: task.target.folder.trim() as Location["folder"],
									},
								};
							}
						}
						things.release();

						// Either reuse an existing session or create a fresh session with model + location.
						let sessionId: SessionId;
						if (task.sessionMode === "reuse" && task.reuseSessionId.trim() !== "") {
							sessionId = task.reuseSessionId.trim() as SessionId;
						} else {
							const ws = await ownerCtx.get(Workspace, { workspace: targetWorkspace });
							try {
								if (!ws.makeWorkspace) {
									throw new Error("Owner cannot create sessions in target workspace");
								}
								const modelChoice: ModelChoice | undefined =
									task.model?.provider.trim() && task.model.model.trim()
										? {
												provider: task.model.provider.trim() as ModelChoice["provider"],
												model: task.model.model.trim() as ModelChoice["model"],
												thinking: (task.model.thinking.trim() || "off") as ModelChoice["thinking"],
											}
										: undefined;
								const stamp = new Date(startedAt).toISOString().slice(0, 16).replace("T", " ");
								const made = await ws.makeWorkspace(
									{
										kind: SessionWorkspace.name,
										name: `${task.name} · ${stamp}`.slice(0, 90),
										input: {
											shared: false,
											...(modelChoice ? { model: modelChoice } : {}),
											...(location ? { location } : {}),
										},
									},
									ownerCtx,
								);
								sessionId = sessionOf(made.workspace);
							} finally {
								ws.release();
							}
						}

						// Deliver the automation prompt to the session's main conversation.
						const conv = await ownerCtx.get(AgentConversation, { session: sessionId, conversation: ROOT_MAIN });
						try {
							if (!conv.submit) {
								throw new Error("Cannot submit prompt to session conversation");
							}
							await conv.submit(
								{
									parts: [task.prompt],
									whenBusy: "followUp",
									requestId: `automation:${task.id}:${runId}`,
								},
								ownerCtx,
							);
						} finally {
							conv.release();
						}

						return { sessionId, createdMachine };
					},
					BACKGROUND_CONTEXT,
					{ principal: ownerPrincipal },
				);

				spawnedSessionId = result.sessionId;
				provisionedMachineId = result.createdMachine;
			} catch (err) {
				errorText = (err instanceof Error ? err.message : String(err)).slice(0, 580);
			}

			const finishedAt = epochNow();
			const run: AutomationRunRecord = {
				id: runId,
				automationId: task.id,
				automationName: task.name,
				trigger,
				startedAt,
				finishedAt,
				status: errorText === "" ? "launched" : "error",
				sessionId: spawnedSessionId,
				machineId: provisionedMachineId,
				error: errorText,
			};
			await saveRunRecord(run, ctx);

			// Update latest status / reuseSessionId on the automation record.
			const latest = tasksWatch.value.find((t) => t.id === task.id) ?? task;
			const updated: AutomationRecord = {
				...latest,
				lastRunAt: startedAt,
				lastRunStatus: run.status,
				lastRunError: errorText,
				lastSessionId: spawnedSessionId || latest.lastSessionId,
				reuseSessionId:
					latest.sessionMode === "reuse" && latest.reuseSessionId === "" && spawnedSessionId !== ""
						? spawnedSessionId
						: latest.reuseSessionId,
				runCount: latest.runCount + 1,
				updatedAt: finishedAt,
			};
			await saveTaskRecord(updated, ctx);
			return run;
		};

		const pollDueAutomations = async () => {
			const now = Date.now();
			const due = tasksWatch.value.filter(
				(t) => t.enabled && t.nextRunAt !== null && t.nextRunAt <= now && !inFlight.has(t.id),
			);
			for (const task of due) {
				inFlight.add(task.id);
				try {
					// Advance nextRunAt FIRST so a crash or restart mid-execution never double-fires!
					const nextMs = computeNextRunAt(task.schedule, task.timezone, now);
					const nextEnabled = task.schedule.type === "once" ? false : task.enabled;
					const advanced: AutomationRecord = {
						...task,
						enabled: nextEnabled,
						nextRunAt: nextEnabled && nextMs !== null ? epochOf(nextMs) : null,
						updatedAt: epochNow(),
					};
					await saveTaskRecord(advanced, BACKGROUND_CONTEXT);
					await executeAutomation(advanced, "schedule", BACKGROUND_CONTEXT);
				} catch {
					// Failure is recorded in run history; keep loop alive for other automations.
				} finally {
					inFlight.delete(task.id);
				}
			}
		};

		self.open(
			async (ctx) => {
				const loaded = await reloadTasks(ctx);
				// Recompute missing nextRunAt on startup for enabled tasks.
				const now = Date.now();
				for (const task of loaded) {
					if (task.enabled && task.nextRunAt === null) {
						const nextMs = computeNextRunAt(task.schedule, task.timezone, now);
						if (nextMs !== null) {
							await saveTaskRecord({ ...task, nextRunAt: epochOf(nextMs) }, ctx);
						}
					}
				}
				tickTimer = setInterval(() => {
					void pollDueAutomations();
				}, SCHEDULER_TICK_MS);
				tickTimer.unref();
			},
			() => {
				if (tickTimer !== undefined) {
					clearInterval(tickTimer);
					tickTimer = undefined;
				}
			},
		);

		return {
			tasks: self.derive([tasksWatch], ([rows]) => [...rows]),
			revision: self.derive([revision], ([now]) => now),

			create: async ({ input, ownerPerson, ownerName }, ctx) => {
				validateSchedule(input.schedule);
				const timezone = input.timezone?.trim() || DEFAULT_PRIMARY_TZ;
				if (!isValidTimeZone(timezone)) {
					throw invalid("args", `automations: unknown timezone "${timezone}"`);
				}
				const secondaryTimezone = input.secondaryTimezone?.trim() || DEFAULT_SECONDARY_TZ;
				if (!isValidTimeZone(secondaryTimezone)) {
					throw invalid("args", `automations: unknown secondary timezone "${secondaryTimezone}"`);
				}
				const now = Date.now();
				const enabled = input.enabled ?? true;
				const nextMs = enabled ? computeNextRunAt(input.schedule, timezone, now) : null;
				const record: AutomationRecord = {
					id: uuidv7(),
					name: input.name.trim(),
					description: (input.description ?? "").trim(),
					prompt: input.prompt.trim(),
					enabled,
					timezone,
					secondaryTimezone,
					schedule: input.schedule,
					model: input.model ?? null,
					target: input.target ?? DEFAULT_TARGET,
					sessionMode: input.sessionMode ?? "new",
					reuseSessionId: (input.reuseSessionId ?? "").trim(),
					ownerPerson: ownerPerson as PersonId,
					ownerName: ownerName || "Owner",
					nextRunAt: nextMs !== null ? epochOf(nextMs) : null,
					lastRunAt: null,
					lastRunStatus: "never",
					lastRunError: "",
					lastSessionId: "",
					runCount: 0,
					createdAt: epochOf(now),
					updatedAt: epochOf(now),
				};
				return await saveTaskRecord(record, ctx);
			},

			update: async (patch, ctx) => {
				const existing = tasksWatch.value.find((t) => t.id === patch.id);
				if (!existing) throw invalid("args", `automations: unknown automation "${patch.id}"`);

				const schedule = patch.schedule ?? existing.schedule;
				validateSchedule(schedule);
				const timezone =
					patch.timezone !== undefined ? patch.timezone.trim() || DEFAULT_PRIMARY_TZ : existing.timezone;
				if (!isValidTimeZone(timezone)) {
					throw invalid("args", `automations: unknown timezone "${timezone}"`);
				}
				const secondaryTimezone =
					patch.secondaryTimezone !== undefined
						? patch.secondaryTimezone.trim() || DEFAULT_SECONDARY_TZ
						: existing.secondaryTimezone;
				if (!isValidTimeZone(secondaryTimezone)) {
					throw invalid("args", `automations: unknown secondary timezone "${secondaryTimezone}"`);
				}
				const enabled = patch.enabled ?? existing.enabled;
				const scheduleChanged =
					patch.schedule !== undefined ||
					patch.timezone !== undefined ||
					(patch.enabled === true && !existing.enabled);
				const nextMs = !enabled
					? null
					: scheduleChanged || existing.nextRunAt === null
						? computeNextRunAt(schedule, timezone, Date.now())
						: existing.nextRunAt;

				const updated: AutomationRecord = {
					...existing,
					name: patch.name !== undefined ? patch.name.trim() : existing.name,
					description: patch.description !== undefined ? patch.description.trim() : existing.description,
					prompt: patch.prompt !== undefined ? patch.prompt.trim() : existing.prompt,
					enabled,
					timezone,
					secondaryTimezone,
					schedule,
					model: patch.model !== undefined ? patch.model : existing.model,
					target: patch.target !== undefined ? patch.target : existing.target,
					sessionMode: patch.sessionMode ?? existing.sessionMode,
					reuseSessionId:
						patch.reuseSessionId !== undefined ? patch.reuseSessionId.trim() : existing.reuseSessionId,
					nextRunAt: nextMs !== null ? epochOf(nextMs) : null,
					updatedAt: epochNow(),
				};
				return await saveTaskRecord(updated, ctx);
			},

			remove: async ({ id }, ctx) => {
				await self.tx((tx) => tx.delete(tasksTable, { id }), ctx);
				tasksWatch.set(tasksWatch.value.filter((t) => t.id !== id));
				bump();
				return true;
			},

			runNow: async ({ id, trigger }, ctx) => {
				const existing = tasksWatch.value.find((t) => t.id === id);
				if (!existing) throw invalid("args", `automations: unknown automation "${id}"`);
				return await executeAutomation(existing, trigger, ctx);
			},

			listRuns: async ({ automationId, limit }, ctx) => {
				const max = Math.min(100, Math.max(1, limit ?? 30));
				const page = await self.tx(async (tx) => {
					const q = automationId?.trim()
						? query(RunsTable)
								.where((row) => eq(row.automationId, automationId.trim()))
								.orderBy((row) => row.startedAt, "desc")
						: query(RunsTable).orderBy((row) => row.startedAt, "desc");
					return await tx.page(runsTable, q, max);
				}, ctx);
				return page.items.map((r) => r.data);
			},

			listWorkspaces: async (_args, ctx) => {
				const out: { id: WorkspaceId; name: string }[] = [];
				try {
					const things = await ctx.get(Things, {});
					try {
						const pi = await things.pi({}, ctx);
						out.push({ id: pi, name: "Global (Pi root)" });
						const list = await ctx.get(ThingsList, { workspace: pi, kind: Project.name, from: "" });
						try {
							const watch = await list.list.watch(ctx);
							try {
								for (const row of watch.value.rows) {
									out.push({ id: row.thing as unknown as WorkspaceId, name: row.name || row.thing });
								}
							} finally {
								await watch.stop();
							}
						} finally {
							list.release();
						}
					} finally {
						things.release();
					}
				} catch {
					// Return whatever workspaces were discoverable.
				}
				return out;
			},

			resolveExclusiveOwner: async ({ session }, ctx) => {
				const resolved = await resolveExclusiveOwnerForSession(session, ctx);
				return { person: resolved.person, name: resolved.name };
			},
		};
	});

	host.serve(
		AutomationsHub,
		(_params, _principal, admitted, self) => {
			const store = self.get(AutomationsStore, {});

			const authorizeAndResolveOwner = async (
				ctx: Ctx<PiRoamPrincipal>,
			): Promise<{ readonly person: string; readonly name: string }> => {
				if (admitted.isOwner) {
					if (admitted.person) {
						return { person: admitted.person, name: admitted.personName || "Owner" };
					}
					throw forbidden("automations: owner identity required");
				}
				if (admitted.isWorker && admitted.session) {
					return await store.resolveExclusiveOwner({ session: admitted.session }, ctx);
				}
				throw forbidden("automations: only the Pi owner or an exclusive owner session may manage automations");
			};

			return {
				tasks: admitted.isOwner ? store.tasks : constant<AutomationRecord[]>([]),
				canManage: constant(admitted.isOwner),
				revision: store.revision,

				listTasks: async (_args, ctx) => {
					await authorizeAndResolveOwner(ctx);
					return [...store.tasks.value];
				},
				create: async (input, ctx) => {
					const ownerInfo = await authorizeAndResolveOwner(ctx);
					return await store.create({ input, ownerPerson: ownerInfo.person, ownerName: ownerInfo.name }, ctx);
				},
				update: async (patch, ctx) => {
					await authorizeAndResolveOwner(ctx);
					return await store.update(patch, ctx);
				},
				remove: async ({ id }, ctx) => {
					await authorizeAndResolveOwner(ctx);
					return await store.remove({ id }, ctx);
				},
				runNow: async ({ id, trigger }, ctx) => {
					await authorizeAndResolveOwner(ctx);
					return await store.runNow({ id, trigger: trigger ?? (admitted.isWorker ? "agent" : "manual") }, ctx);
				},
				listRuns: async (args, ctx) => {
					await authorizeAndResolveOwner(ctx);
					return await store.listRuns(args, ctx);
				},
				listWorkspaces: async (_args, ctx) => {
					await authorizeAndResolveOwner(ctx);
					return await store.listWorkspaces({}, ctx);
				},
			};
		},
		{ admit: hubAccess },
	);
});
