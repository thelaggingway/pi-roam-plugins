// Dedicated SQLite persistence for `fleet.instabox`:
// - `MachinesTable` (`fleet.instabox.machines`): durable machine records outside removable Roam Things, with
//   indexes enforcing unique live claims per `cloudMachineId` and per `boundSessionId` (one session per box).
// - `DeletionJournalTable` (`fleet.instabox.deletion-journal`): append-only lifecycle & cleanup audit trail that
//   survives Roam archive/delete (`deleted` hook marks orphaned and journals, never cascades to cloud DELETE).
// - `ControllerDoc` (`fleet.instabox.controller-config`): fleet settings + opaque Secrets vault token only (NEVER raw API keys).
// - `MachineLiveDoc`: in-memory reactive mirror hydrated from SQLite on activation so Thing views update live.

import {
	arr,
	bool,
	eq,
	type FacetHost,
	int,
	invalid,
	keyed,
	method,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	query,
	type Static,
	str,
	union,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { type CleanupStatus, type CloudState, InstaboxMachineId } from "./contract.ts";
import { messages } from "./messages.ts";
import {
	type AuthMode,
	ControllerConfigPatch,
	DEFAULT_AUTO_SUSPEND_SECONDS,
	DEFAULT_DELETE_GRACE_MS,
	DEFAULT_TEMPLATE,
	DEFAULT_VM_BOUND_TOOLS,
	DEFAULT_WORKSPACE_DIR,
	JournalRowView,
	SHARED_MULTI_SESSION,
} from "./own.ts";
import { instaboxPlugin } from "./plugin.ts";

/** Full durable machine row stored in SQLite (no column bounds/patterns; all indexed columns are non-optional primitives). */
export const StoredMachineRow = obj({
	thing: InstaboxMachineId,
	cloudMachineId: str(),
	machineName: str(),
	cloudState: str(),
	snapshotId: str(),
	template: str(),
	autoSuspendSeconds: int(),
	workspaceDir: str(),
	boundSessionId: str(),
	activeLeaseCount: int(),
	settledAt: int(),
	deleteEligibleAt: int(),
	quarantineReason: str(),
	cleanupStatus: str(),
	verifiedGeneration: int(),
	generation: int(),
	orphaned: bool(),
	createdAt: int(),
	updatedAt: int(),
});

/** Stored machine row (see `StoredMachineRow`). */
export type StoredMachineRow = Static<typeof StoredMachineRow>;

/** Partial patch applied atomically to a stored machine row. */
export const MachineRowPatch = obj({
	machineName: opt(str()),
	cloudState: opt(str()),
	snapshotId: opt(str()),
	template: opt(str()),
	autoSuspendSeconds: opt(int()),
	workspaceDir: opt(str()),
	boundSessionId: opt(str()),
	activeLeaseCount: opt(int()),
	settledAt: opt(int()),
	deleteEligibleAt: opt(int()),
	quarantineReason: opt(str()),
	cleanupStatus: opt(str()),
	verifiedGeneration: opt(int()),
	generation: opt(int()),
	orphaned: opt(bool()),
});

/** Machine patch (see `MachineRowPatch`). */
export type MachineRowPatch = Static<typeof MachineRowPatch>;

/** Controller configuration stored in Chord persistent document (holds only opaque `apiKeyToken`, never plaintext keys). */
export const StoredController = obj({
	apiBaseUrl: str(),
	authMode: str(),
	apiKeyToken: str(),
	cliAuthenticated: bool(),
	cliUser: str(),
	defaultTemplate: str(),
	defaultSnapshotId: str(),
	defaultAutoSuspendSeconds: int(),
	githubSecret: opt(bool()),
	deletionArmed: bool(),
	deleteGracePeriodMs: int(),
	sshGatewayHost: str(),
	sshGatewayPort: int(),
	sshKnownHostsFile: str(),
	launcherCommand: arr(str()),
	launcherWorkspaceRoot: str(),
	vmBoundTools: arr(str()),
});

/** Stored controller config (see `StoredController`). */
export type StoredController = Static<typeof StoredController>;

/** Durable SQLite table of InstaBox machines (survives Roam archive/delete). */
const MachinesTable = instaboxPlugin.table("machines", {
	version: 1,
	columns: {
		thing: str<InstaboxMachineId>(),
		cloudMachineId: str(),
		machineName: str(),
		cloudState: str(),
		snapshotId: str(),
		template: str(),
		autoSuspendSeconds: int(),
		workspaceDir: str(),
		boundSessionId: str(),
		activeLeaseCount: int(),
		settledAt: int(),
		deleteEligibleAt: int(),
		quarantineReason: str(),
		cleanupStatus: str(),
		verifiedGeneration: int(),
		generation: int(),
		orphaned: bool(),
		createdAt: int(),
		updatedAt: int(),
	},
	key: ["thing"],
	indexes: {
		by_cloud_machine: ["cloudMachineId", "thing"],
		by_session: ["boundSessionId", "thing"],
	},
});

/** Append-only SQLite deletion & lifecycle journal (survives Roam archive/delete). */
const DeletionJournalTable = instaboxPlugin.table("deletion-journal", {
	version: 1,
	columns: {
		entryId: str(),
		thing: str(),
		cloudMachineId: str(),
		event: str(),
		detail: str(),
		generation: int(),
		createdAt: int(),
	},
	key: ["entryId"],
	indexes: {
		by_cloud_machine: ["cloudMachineId", "createdAt", "entryId"],
		by_thing: ["thing", "createdAt", "entryId"],
	},
});

function initialLauncherCommand(): string[] {
	const raw = process.env.FLEET_INSTABOX_LAUNCHER_CMD;
	if (!raw) return [];
	try {
		const parsed = JSON.parse(raw) as unknown;
		return Array.isArray(parsed) && parsed.every((item) => typeof item === "string") ? parsed : [];
	} catch {
		return [];
	}
}

/** Persistent document for fleet controller settings (never stores plaintext secrets). */
const ControllerDoc = instaboxPlugin.document("controller-config", {
	schema: StoredController,
	version: 2,
	migrate: (old) => ({ ...(old as StoredController), githubSecret: false }),
	persist: true,
	initial: (): StoredController => ({
		apiBaseUrl: "https://api.instabox.sh",
		authMode: "both",
		apiKeyToken: "",
		cliAuthenticated: false,
		cliUser: "",
		defaultTemplate: DEFAULT_TEMPLATE,
		defaultSnapshotId: "",
		defaultAutoSuspendSeconds: DEFAULT_AUTO_SUSPEND_SECONDS,
		deletionArmed: false,
		deleteGracePeriodMs: DEFAULT_DELETE_GRACE_MS,
		sshGatewayHost: "ssh.instabox.sh",
		sshGatewayPort: 22,
		sshKnownHostsFile: "",
		launcherCommand: initialLauncherCommand(),
		launcherWorkspaceRoot: "",
		vmBoundTools: [...DEFAULT_VM_BOUND_TOOLS],
	}),
	checkpointWhen: () => true,
});

/** Blank row returned before a machine is created or hydrated. */
export function emptyMachineRow(thing: InstaboxMachineId = "" as InstaboxMachineId): StoredMachineRow {
	return {
		thing,
		cloudMachineId: "",
		machineName: "",
		cloudState: "unknown",
		snapshotId: "",
		template: "",
		autoSuspendSeconds: DEFAULT_AUTO_SUSPEND_SECONDS,
		workspaceDir: DEFAULT_WORKSPACE_DIR,
		boundSessionId: "",
		activeLeaseCount: 0,
		settledAt: 0,
		deleteEligibleAt: 0,
		quarantineReason: "",
		cleanupStatus: "idle",
		verifiedGeneration: 0,
		generation: 0,
		orphaned: false,
		createdAt: 0,
		updatedAt: 0,
	};
}

/** Reactive in-memory mirror hydrated from SQLite on store open so Thing objects derive live state cleanly. */
const MachineLiveDoc = instaboxPlugin.document("machines-live", {
	schema: StoredMachineRow,
	version: 1,
	keyed: true,
	persist: false,
	initial: () => emptyMachineRow(),
});

/** Coerce stored string into valid `CloudState`. */
export function asCloudState(value: string): CloudState {
	switch (value) {
		case "running":
		case "suspended":
		case "stopped":
		case "provisioning":
		case "quarantined":
		case "unknown":
			return value;
		default:
			return "unknown";
	}
}

/** Coerce stored string into valid `CleanupStatus`. */
export function asCleanupStatus(value: string): CleanupStatus {
	switch (value) {
		case "idle":
		case "unverified":
		case "settled":
		case "clean":
		case "dirty":
		case "quarantined":
		case "deleted":
			return value;
		default:
			return "idle";
	}
}

/** Coerce stored string into valid `AuthMode`. */
export function asAuthMode(value: string): AuthMode {
	switch (value) {
		case "cli":
		case "api-key":
		case "both":
			return value;
		default:
			return "both";
	}
}

/** Local store service for `fleet.instabox`. */
export const InstaboxStore = instaboxPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		/** Reactive machine snapshots keyed by `InstaboxMachineId`. */
		machines: keyed(StoredMachineRow),
		/** Reactive controller config document. */
		controller: StoredController,
		/** Reads one machine row directly from SQLite (`null` if absent). */
		getMachine: method(obj({ thing: InstaboxMachineId }), union([StoredMachineRow, nul()])),
		/** Lists all non-orphaned machine rows from SQLite. */
		listMachines: method(undefined, arr(StoredMachineRow)),
		/** Inserts a new machine row, enforcing unique live `cloudMachineId` and `boundSessionId`. */
		insertMachine: method(obj({ row: StoredMachineRow }), StoredMachineRow),
		/** Atomically patches an existing machine row, enforcing unique `boundSessionId` when changed. */
		patchMachine: method(obj({ thing: InstaboxMachineId, patch: MachineRowPatch }), StoredMachineRow),
		/** Marks a machine orphaned in SQLite (Roam Thing deleted) while preserving the durable record. */
		markOrphaned: method(obj({ thing: InstaboxMachineId }), union([StoredMachineRow, nul()])),
		/** Resets any non-zero activeLeaseCount left from a prior crashed server process back to 0. */
		reconcileLeasesOnStartup: method(undefined, int()),
		/** Appends an immutable audit entry to the SQLite deletion journal. */
		appendJournal: method(
			obj({
				thing: str(),
				cloudMachineId: str(),
				event: str(),
				detail: str(),
				generation: int(),
			}),
			JournalRowView,
		),
		/** Lists journal entries for a given `cloudMachineId` (oldest first). */
		journalByCloudMachine: method(obj({ cloudMachineId: str() }), arr(JournalRowView)),
		/** Updates controller configuration fields. */
		patchController: method(
			obj({
				patch: ControllerConfigPatch,
				apiKeyToken: opt(str()),
				cliAuthenticated: opt(bool()),
				cliUser: opt(str()),
			}),
			StoredController,
		),
	},
});

/** Serves `InstaboxStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(InstaboxStore, (_params, self) => {
		const machinesTable = self.table(MachinesTable);
		const journalTable = self.table(DeletionJournalTable);
		const controllerDoc = self.document(ControllerDoc);
		const liveDoc = self.document(MachineLiveDoc);

		// Hydrate the reactive in-memory mirror from durable SQLite on startup/restart.
		self.open(
			async (ctx) => {
				const rows = await self.tx(async (tx) => {
					const all: StoredMachineRow[] = [];
					const page = await tx.page(machinesTable, query(MachinesTable), 500);
					all.push(...page.items);
					return all;
				}, ctx);
				for (const row of rows) {
					await liveDoc.change(
						row.thing,
						(draft) => {
							Object.assign(draft, row);
						},
						ctx,
					);
				}
				return true;
			},
			() => {},
		);

		return {
			machines: liveDoc,
			controller: controllerDoc,

			getMachine: ({ thing }, ctx) => self.tx(async (tx) => (await tx.get(machinesTable, { thing })) ?? null, ctx),

			listMachines: (ctx) =>
				self.tx(async (tx) => {
					const page = await tx.page(machinesTable, query(MachinesTable), 500);
					return page.items.filter((row) => !row.orphaned);
				}, ctx),

			insertMachine: async ({ row }, ctx) => {
				const inserted = await self.tx(async (tx) => {
					// Enforce unique live claim per cloudMachineId.
					const byCloud = await tx.page(
						machinesTable,
						query(MachinesTable).where((r) => eq(r.cloudMachineId, row.cloudMachineId)),
						10,
					);
					for (const existing of byCloud.items) {
						if (!existing.orphaned && existing.thing !== row.thing) {
							throw invalid(
								"args",
								`fleet.instabox: cloud machine ${row.cloudMachineId} is already claimed by ${existing.thing}`,
								{ message: messages.message("duplicateCloudMachine") },
							);
						}
					}
					// Enforce one-session-per-box uniqueness if a specific session is bound (`*` = shared multi-thread box).
					if (row.boundSessionId !== "" && row.boundSessionId !== SHARED_MULTI_SESSION) {
						const bySession = await tx.page(
							machinesTable,
							query(MachinesTable).where((r) => eq(r.boundSessionId, row.boundSessionId)),
							10,
						);
						for (const existing of bySession.items) {
							if (!existing.orphaned && existing.thing !== row.thing) {
								throw invalid(
									"args",
									`fleet.instabox: session ${row.boundSessionId} is already bound to ${existing.thing}`,
									{ message: messages.message("duplicateSessionBinding") },
								);
							}
						}
					}
					tx.put(machinesTable, row);
					return row;
				}, ctx);
				await liveDoc.change(
					inserted.thing,
					(draft) => {
						Object.assign(draft, inserted);
					},
					ctx,
				);
				return inserted;
			},

			patchMachine: async ({ thing, patch }, ctx) => {
				const updated = await self.tx(async (tx) => {
					const current = await tx.get(machinesTable, { thing });
					if (current === undefined) {
						throw invalid("args", `fleet.instabox: machine ${thing} not found in store`, {
							message: messages.message("machineMissing"),
						});
					}
					const nextSession = patch.boundSessionId ?? current.boundSessionId;
					if (
						nextSession !== "" &&
						nextSession !== SHARED_MULTI_SESSION &&
						nextSession !== current.boundSessionId
					) {
						const bySession = await tx.page(
							machinesTable,
							query(MachinesTable).where((r) => eq(r.boundSessionId, nextSession)),
							10,
						);
						for (const existing of bySession.items) {
							if (!existing.orphaned && existing.thing !== thing) {
								throw invalid(
									"args",
									`fleet.instabox: session ${nextSession} is already bound to ${existing.thing}`,
									{ message: messages.message("duplicateSessionBinding") },
								);
							}
						}
					}
					const next: StoredMachineRow = {
						...current,
						...(patch.machineName !== undefined ? { machineName: patch.machineName } : {}),
						...(patch.cloudState !== undefined ? { cloudState: patch.cloudState } : {}),
						...(patch.snapshotId !== undefined ? { snapshotId: patch.snapshotId } : {}),
						...(patch.template !== undefined ? { template: patch.template } : {}),
						...(patch.autoSuspendSeconds !== undefined ? { autoSuspendSeconds: patch.autoSuspendSeconds } : {}),
						...(patch.workspaceDir !== undefined ? { workspaceDir: patch.workspaceDir } : {}),
						...(patch.boundSessionId !== undefined ? { boundSessionId: patch.boundSessionId } : {}),
						...(patch.activeLeaseCount !== undefined ? { activeLeaseCount: patch.activeLeaseCount } : {}),
						...(patch.settledAt !== undefined ? { settledAt: patch.settledAt } : {}),
						...(patch.deleteEligibleAt !== undefined ? { deleteEligibleAt: patch.deleteEligibleAt } : {}),
						...(patch.quarantineReason !== undefined ? { quarantineReason: patch.quarantineReason } : {}),
						...(patch.cleanupStatus !== undefined ? { cleanupStatus: patch.cleanupStatus } : {}),
						...(patch.verifiedGeneration !== undefined ? { verifiedGeneration: patch.verifiedGeneration } : {}),
						...(patch.generation !== undefined ? { generation: patch.generation } : {}),
						...(patch.orphaned !== undefined ? { orphaned: patch.orphaned } : {}),
						updatedAt: Date.now(),
					};
					tx.put(machinesTable, next);
					return next;
				}, ctx);
				await liveDoc.change(
					updated.thing,
					(draft) => {
						Object.assign(draft, updated);
					},
					ctx,
				);
				return updated;
			},

			markOrphaned: async ({ thing }, ctx) => {
				const updated = await self.tx(async (tx) => {
					const current = await tx.get(machinesTable, { thing });
					if (current === undefined) return null;
					const next: StoredMachineRow = {
						...current,
						orphaned: true,
						boundSessionId: "",
						activeLeaseCount: 0,
						generation: current.generation + 1,
						updatedAt: Date.now(),
					};
					tx.put(machinesTable, next);
					return next;
				}, ctx);
				if (updated !== null) {
					await liveDoc.change(
						updated.thing,
						(draft) => {
							Object.assign(draft, updated);
						},
						ctx,
					);
				}
				return updated;
			},

			reconcileLeasesOnStartup: async (ctx) => {
				const reconciled = await self.tx(async (tx) => {
					const page = await tx.page(machinesTable, query(MachinesTable), 500);
					const changed: StoredMachineRow[] = [];
					for (const row of page.items) {
						if (row.activeLeaseCount > 0) {
							const next: StoredMachineRow = {
								...row,
								activeLeaseCount: 0,
								updatedAt: Date.now(),
							};
							tx.put(machinesTable, next);
							changed.push(next);
						}
					}
					return changed;
				}, ctx);
				for (const row of reconciled) {
					await liveDoc.change(
						row.thing,
						(draft) => {
							Object.assign(draft, row);
						},
						ctx,
					);
				}
				return reconciled.length;
			},

			appendJournal: ({ thing, cloudMachineId, event, detail, generation }, ctx) =>
				self.tx(async (tx) => {
					const entry = {
						entryId: uuidv7(),
						thing,
						cloudMachineId,
						event,
						detail,
						generation,
						createdAt: Date.now(),
					};
					tx.put(journalTable, entry);
					return entry;
				}, ctx),

			journalByCloudMachine: ({ cloudMachineId }, ctx) =>
				self.tx(async (tx) => {
					const page = await tx.page(
						journalTable,
						query(DeletionJournalTable)
							.where((r) => eq(r.cloudMachineId, cloudMachineId))
							.orderBy((r) => r.createdAt, "asc"),
						200,
					);
					return page.items;
				}, ctx),

			patchController: async ({ patch, apiKeyToken, cliAuthenticated, cliUser }, ctx) => {
				await controllerDoc.change((draft) => {
					if (patch.apiBaseUrl !== undefined) draft.apiBaseUrl = patch.apiBaseUrl.replace(/\/+$/, "");
					if (patch.authMode !== undefined) draft.authMode = patch.authMode;
					if (patch.defaultTemplate !== undefined) draft.defaultTemplate = patch.defaultTemplate;
					if (patch.defaultSnapshotId !== undefined) draft.defaultSnapshotId = patch.defaultSnapshotId;
					if (patch.defaultAutoSuspendSeconds !== undefined)
						draft.defaultAutoSuspendSeconds = patch.defaultAutoSuspendSeconds;
					if (patch.githubSecret !== undefined) draft.githubSecret = patch.githubSecret;
					if (patch.deletionArmed !== undefined) draft.deletionArmed = patch.deletionArmed;
					if (patch.deleteGracePeriodMs !== undefined) draft.deleteGracePeriodMs = patch.deleteGracePeriodMs;
					if (patch.sshGatewayHost !== undefined) draft.sshGatewayHost = patch.sshGatewayHost;
					if (patch.sshGatewayPort !== undefined) draft.sshGatewayPort = patch.sshGatewayPort;
					if (patch.sshKnownHostsFile !== undefined) draft.sshKnownHostsFile = patch.sshKnownHostsFile;
					if (patch.launcherCommand !== undefined) draft.launcherCommand = [...patch.launcherCommand];
					if (patch.launcherWorkspaceRoot !== undefined) draft.launcherWorkspaceRoot = patch.launcherWorkspaceRoot;
					if (patch.vmBoundTools !== undefined) draft.vmBoundTools = [...patch.vmBoundTools];
					if (apiKeyToken !== undefined) draft.apiKeyToken = apiKeyToken;
					if (cliAuthenticated !== undefined) draft.cliAuthenticated = cliAuthenticated;
					if (cliUser !== undefined) draft.cliUser = cliUser;
				}, ctx);
				return controllerDoc.value;
			},
		};
	});
}
