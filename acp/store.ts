// Server-side SQLite persistence (`AcpStore`) for `acp`:
// - Stores providers (never plaintext API keys — only opaque `Secrets` tokens) and sessions.
// - Enforces canonical `profileDir` non-overlap on the same machine.
// - Recovers stuck sessions (`running`, `waiting_permission`, `waiting_elicitation`) cleanly on startup.
// - Resolves a session workspace's unique `by: { kind: "system", as: "maker" }` person via `ShareList`
//   on the server principal for strict single-owner Antigravity enforcement.

import {
	arr,
	bool,
	type Context,
	eq,
	evolveTable,
	type FacetHost,
	int,
	invalid,
	json,
	method,
	NO_THING,
	nul,
	num,
	obj,
	opt,
	type PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	ShareList,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { profileDirsOverlap } from "./acp/harness.ts";
import {
	AcpAuthStatus,
	AcpCheckpoint,
	AcpHarness,
	type AcpProviderId,
	AcpProviderInfo,
	type AcpSessionId,
	AcpSessionState,
	AcpSessionStatus,
	emptyCapabilities,
	emptyUsageMetrics,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { acpPlugin } from "./plugin.ts";

// --- SQL-safe schemas (NO length bounds or patterns per Pi Roam 1.10.0 rules!) ---

const StoredConfigChoice = obj({
	value: str(),
	name: str(),
	description: opt(str()),
});

const StoredConfigOption = obj({
	id: str(),
	name: str(),
	category: str(),
	current: str(),
	choices: arr(StoredConfigChoice),
});

const StoredModelInfo = obj({
	id: str(),
	name: str(),
	description: opt(str()),
	thoughtLevels: opt(arr(str())),
});

const StoredModeInfo = obj({
	id: str(),
	name: str(),
	description: opt(str()),
});

const StoredCapabilities = obj({
	protocolVersion: int(),
	loadSession: bool(),
	resumeSession: bool(),
	forkSession: bool(),
	closeSession: bool(),
});

const StoredAuthSummary = obj({
	status: AcpAuthStatus,
	method: str(),
	detail: str(),
	hasApiKey: bool(),
	updatedAt: int(),
});

const StoredProviderData = obj({
	detectedAgentName: str(),
	detectedVersion: str(),
	isAntigravity: bool(),
	auth: StoredAuthSummary,
	capabilities: StoredCapabilities,
	models: arr(StoredModelInfo),
	modes: arr(StoredModeInfo),
	configOptions: arr(StoredConfigOption),
	updatedAt: int(),
});
type StoredProviderData = Static<typeof StoredProviderData>;

const StoredToolDiff = obj({
	path: str(),
	oldText: opt(str()),
	newText: str(),
});

const StoredToolCallItem = obj({
	id: str(),
	title: str(),
	kind: str(),
	status: str(),
	input: str(),
	output: str(),
	diffs: arr(StoredToolDiff),
});

const StoredTranscriptItemV1 = obj({
	id: str(),
	role: str(),
	text: str(),
	thought: str(),
	tools: arr(StoredToolCallItem),
	status: str(),
	error: str(),
	createdAt: int(),
	updatedAt: int(),
});

const StoredTranscriptItem = obj({
	id: str(),
	role: str(),
	text: str(),
	thought: str(),
	tools: arr(StoredToolCallItem),
	status: str(),
	error: str(),
	createdAt: int(),
	updatedAt: int(),
	ttftMs: opt(int()),
	durationMs: opt(int()),
	outputTokens: opt(int()),
	tokensPerSecond: opt(num()),
});

const StoredUsageMetrics = obj({
	inputTokens: int(),
	outputTokens: int(),
	cachedTokens: int(),
	contextUsed: int(),
	contextSize: int(),
	costUsd: num(),
	tokensPerSecond: num(),
	durationMs: int(),
});

const StoredPermissionOption = obj({
	optionId: str(),
	name: str(),
	kind: str(),
});

const StoredPendingPermission = obj({
	requestId: str(),
	title: str(),
	description: str(),
	kind: str(),
	isInteraction: bool(),
	options: arr(StoredPermissionOption),
	createdAt: int(),
});

const StoredElicitationField = obj({
	name: str(),
	label: str(),
	description: str(),
	type: str(),
	required: bool(),
	options: arr(str()),
	allowOther: bool(),
});

const StoredPendingElicitation = obj({
	requestId: str(),
	message: str(),
	fields: arr(StoredElicitationField),
	createdAt: int(),
});

const StoredSessionDataV1 = obj({
	harness: AcpHarness,
	retryMessage: str(),
	error: str(),
	model: str(),
	thoughtLevel: str(),
	mode: str(),
	models: arr(StoredModelInfo),
	modes: arr(StoredModeInfo),
	configOptions: arr(StoredConfigOption),
	usage: StoredUsageMetrics,
	capabilities: StoredCapabilities,
	pendingPermission: union([StoredPendingPermission, nul()]),
	pendingElicitation: union([StoredPendingElicitation, nul()]),
	transcript: arr(StoredTranscriptItemV1),
	updatedAt: int(),
});

const StoredSessionData = obj({
	harness: AcpHarness,
	retryMessage: str(),
	error: str(),
	model: str(),
	thoughtLevel: str(),
	mode: str(),
	models: arr(StoredModelInfo),
	modes: arr(StoredModeInfo),
	configOptions: arr(StoredConfigOption),
	usage: StoredUsageMetrics,
	capabilities: StoredCapabilities,
	pendingPermission: union([StoredPendingPermission, nul()]),
	pendingElicitation: union([StoredPendingElicitation, nul()]),
	transcript: arr(StoredTranscriptItem),
	updatedAt: int(),
});
type StoredSessionData = Static<typeof StoredSessionData>;

/** SQL table storing ACP providers (never stores plaintext secrets). */
export const ProvidersTable = acpPlugin.table("providers", {
	version: 1,
	columns: {
		thing: str(),
		workspace: str(),
		ownerPerson: str(),
		harness: str(),
		machine: str(),
		binaryPath: str(),
		profileDir: str(),
		canonicalProfileDir: str(),
		apiKeyToken: str(),
		data: json(StoredProviderData, { version: 1 }),
	},
	key: ["thing"],
	indexes: { by_machine: ["machine", "thing"] },
});

/** SQL table storing ACP sessions and their persisted transcripts/metadata (v1 base preserved for Chord history). */
const SessionsTableV1 = acpPlugin.table("sessions", {
	version: 1,
	columns: {
		thing: str(),
		workspace: str(),
		providerId: str(),
		folder: str(),
		acpSessionId: str(),
		status: str(),
		data: json(StoredSessionDataV1, { version: 1 }),
	},
	key: ["thing"],
	indexes: { by_provider: ["providerId", "thing"] },
});

export const SessionsTable = evolveTable(SessionsTableV1, (t) =>
	t.json(
		"data",
		json(StoredSessionData, {
			version: 2,
			migrate: (old) => old as StoredSessionData,
		}),
	),
);

/** SQL table storing side-effect-free Git tree checkpoints for ACP sessions. */
export const CheckpointsTable = acpPlugin.table("checkpoints", {
	version: 1,
	columns: {
		id: str(),
		thing: str(),
		at: int(),
		folder: str(),
		treeHash: str(),
		headRef: str(),
		label: str(),
	},
	key: ["id"],
	indexes: { by_thing: ["thing", "at"] },
});

/** Server-internal provider record including opaque Secrets token (never exposed to web/worker). */
export const StoredProviderRecord = obj({
	thing: str(),
	workspace: str(),
	ownerPerson: str(),
	harness: AcpHarness,
	machine: str(),
	binaryPath: str(),
	profileDir: str(),
	canonicalProfileDir: str(),
	apiKeyToken: str(),
	info: AcpProviderInfo,
});
export type StoredProviderRecord = Static<typeof StoredProviderRecord>;

/** Server-internal session record. */
export const StoredSessionRecord = obj({
	thing: str(),
	workspace: str(),
	providerId: str(),
	folder: str(),
	acpSessionId: str(),
	status: AcpSessionStatus,
	session: AcpSessionState,
});
export type StoredSessionRecord = Static<typeof StoredSessionRecord>;

const ProviderQueryRow = obj({
	thing: str(),
	info: AcpProviderInfo,
});

const SessionQueryRow = obj({
	thing: str(),
	session: AcpSessionState,
});

/** Local server contract backing `AcpProviderKind` and `AcpSessionKind`. */
export const AcpStore = acpPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		providers: queries(ProviderQueryRow, { one: obj({ thing: str() }) }),
		sessions: queries(SessionQueryRow, { one: obj({ thing: str() }) }),
		createProvider: method(
			obj({
				thing: str(),
				workspace: str(),
				ownerPerson: str(),
				harness: AcpHarness,
				machine: str(),
				binaryPath: str(),
				profileDir: str(),
				canonicalProfileDir: str(),
				isAntigravity: bool(),
			}),
			AcpProviderInfo,
		),
		getProvider: method(obj({ thing: str() }), union([StoredProviderRecord, nul()])),
		updateProvider: method(
			obj({
				thing: str(),
				binaryPath: opt(str()),
				apiKeyToken: opt(str()),
				info: opt(AcpProviderInfo),
			}),
			AcpProviderInfo,
		),
		deleteProvider: method(obj({ thing: str() })),
		createSession: method(
			obj({
				thing: str(),
				workspace: str(),
				providerId: str(),
				harness: AcpHarness,
				folder: str(),
				model: str(),
				thoughtLevel: str(),
				mode: str(),
				models: arr(StoredModelInfo),
				modes: arr(StoredModeInfo),
				configOptions: arr(StoredConfigOption),
				capabilities: StoredCapabilities,
			}),
			AcpSessionState,
		),
		getSession: method(obj({ thing: str() }), union([StoredSessionRecord, nul()])),
		saveSession: method(obj({ thing: str(), session: AcpSessionState }), AcpSessionState),
		updateSessionWorkspace: method(obj({ thing: str(), workspace: str() })),
		deleteSession: method(obj({ thing: str() })),
		addCheckpoint: method(
			obj({
				id: str(),
				thing: str(),
				at: int(),
				folder: str(),
				treeHash: str(),
				headRef: str(),
				label: str(),
			}),
			AcpCheckpoint,
		),
		listCheckpoints: method(obj({ thing: str(), limit: opt(int()) }), arr(AcpCheckpoint)),
		resolveSessionMaker: method(obj({ sessionId: SessionId }), union([str(), nul()])),
	},
});

function toProviderInfo(row: {
	readonly harness: string;
	readonly machine: string;
	readonly binaryPath: string;
	readonly profileDir: string;
	readonly ownerPerson: string;
	readonly data: StoredProviderData;
}): AcpProviderInfo {
	return {
		harness: row.harness as AcpProviderInfo["harness"],
		machine: row.machine as MachineId,
		binaryPath: row.binaryPath,
		profileDir: row.profileDir,
		ownerPerson: row.ownerPerson as PersonId,
		detectedAgentName: row.data.detectedAgentName,
		detectedVersion: row.data.detectedVersion,
		isAntigravity: row.data.isAntigravity,
		auth: row.data.auth,
		capabilities: row.data.capabilities,
		models: row.data.models,
		modes: row.data.modes,
		configOptions: row.data.configOptions,
		updatedAt: row.data.updatedAt,
	};
}

function toSessionState(row: {
	readonly providerId: string;
	readonly folder: string;
	readonly acpSessionId: string;
	readonly status: string;
	readonly data: StoredSessionData;
}): AcpSessionState {
	return {
		providerId: row.providerId as AcpProviderId,
		harness: row.data.harness,
		folder: row.folder,
		acpSessionId: row.acpSessionId,
		status: row.status as AcpSessionState["status"],
		retryMessage: row.data.retryMessage,
		error: row.data.error,
		model: row.data.model,
		thoughtLevel: row.data.thoughtLevel,
		mode: row.data.mode,
		models: row.data.models,
		modes: row.data.modes,
		configOptions: row.data.configOptions,
		usage: row.data.usage,
		capabilities: row.data.capabilities,
		pendingPermission: row.data.pendingPermission,
		pendingElicitation: row.data.pendingElicitation
			? {
					...row.data.pendingElicitation,
					fields: row.data.pendingElicitation.fields.map((f) => ({
						...f,
						type: f.type as "string" | "boolean" | "enum" | "number",
					})),
				}
			: null,
		transcript: row.data.transcript.map((item) => ({
			...item,
			role: item.role as "user" | "assistant" | "system",
			status: item.status as "streaming" | "done" | "cancelled" | "error",
		})),
		updatedAt: row.data.updatedAt,
	};
}

function fromSessionState(state: AcpSessionState): StoredSessionData {
	return {
		harness: state.harness,
		retryMessage: state.retryMessage,
		error: state.error,
		model: state.model,
		thoughtLevel: state.thoughtLevel,
		mode: state.mode,
		models: state.models,
		modes: state.modes,
		configOptions: state.configOptions,
		usage: state.usage,
		capabilities: state.capabilities,
		pendingPermission: state.pendingPermission,
		pendingElicitation: state.pendingElicitation,
		transcript: state.transcript,
		updatedAt: state.updatedAt,
	};
}

/** Serves `AcpStore` on the Pi Roam server host. */
export function serveAcpStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(AcpStore, (_params, self) => {
		const providersTable = self.table(ProvidersTable);
		const sessionsTable = self.table(SessionsTable);
		const checkpointsTable = self.table(CheckpointsTable);
		// Serialize provider creation so concurrent overlap checks + inserts never race.
		let createProviderLock: Promise<unknown> = Promise.resolve();

		// Startup recovery: ensure no session remains stuck in running/waiting_* after a restart.
		self.open(
			async (ctx) => {
				const stuck: {
					thing: string;
					workspace: string;
					providerId: string;
					folder: string;
					acpSessionId: string;
					data: StoredSessionData;
				}[] = [];
				for await (const row of sessionsTable.rows(query(SessionsTable), ctx)) {
					if (
						row.status === "running" ||
						row.status === "waiting_permission" ||
						row.status === "waiting_elicitation"
					) {
						stuck.push(row);
					}
				}
				if (stuck.length > 0) {
					const now = Date.now();
					await self.tx(async (tx) => {
						for (const row of stuck) {
							const recoveredTranscript = row.data.transcript.map((item) =>
								item.status === "streaming"
									? {
											...item,
											status: "error",
											error: "Interrupted by server restart.",
											updatedAt: now,
										}
									: item,
							);
							tx.put(sessionsTable, {
								...row,
								status: "error",
								data: {
									...row.data,
									retryMessage: "",
									error: "Session interrupted by server restart. Resume or send a prompt to reconnect.",
									pendingPermission: null,
									pendingElicitation: null,
									transcript: recoveredTranscript,
									updatedAt: now,
								},
							});
						}
					}, ctx);
				}
			},
			() => {},
		);

		return {
			providers: self.queries(
				providersTable,
				{
					map: (row) => ({ thing: row.thing, info: toProviderInfo(row) }),
				},
				{
					one: ({ thing }) => query(ProvidersTable).where((row) => eq(row.thing, thing)),
				},
			),
			sessions: self.queries(
				sessionsTable,
				{
					map: (row) => ({ thing: row.thing, session: toSessionState(row) }),
				},
				{
					one: ({ thing }) => query(SessionsTable).where((row) => eq(row.thing, thing)),
				},
			),
			createProvider: async (args, ctx) => {
				const runAtomic = async () => {
					const now = Date.now();
					const data: StoredProviderData = {
						detectedAgentName: "",
						detectedVersion: "",
						isAntigravity: args.isAntigravity,
						auth: {
							status: "unknown",
							method: "",
							detail: "",
							hasApiKey: false,
							updatedAt: now,
						},
						capabilities: emptyCapabilities(),
						models: [],
						modes: [],
						configOptions: [],
						updatedAt: now,
					};
					const row = {
						thing: args.thing,
						workspace: args.workspace,
						ownerPerson: args.ownerPerson,
						harness: args.harness,
						machine: args.machine,
						binaryPath: args.binaryPath,
						profileDir: args.profileDir,
						canonicalProfileDir: args.canonicalProfileDir,
						apiKeyToken: "",
						data,
					};
					// Overlap scan and insert run atomically inside a single SQLite write transaction.
					await self.tx(async (tx) => {
						for await (const existing of tx.rows(
							providersTable,
							query(ProvidersTable).where((r) => eq(r.machine, args.machine)),
						)) {
							if (
								existing.thing !== args.thing &&
								profileDirsOverlap(existing.canonicalProfileDir, args.canonicalProfileDir)
							) {
								throw invalid("args", `acp: profileDir overlaps with existing provider ${existing.thing}`, {
									message: messages.message("errProfileOverlap"),
								});
							}
						}
						tx.put(providersTable, row);
					}, ctx);
					return toProviderInfo(row);
				};

				const result = createProviderLock.catch(() => {}).then(runAtomic);
				createProviderLock = result.catch(() => {});
				return await result;
			},
			getProvider: async ({ thing }, ctx) => {
				const row = await self.tx((tx) => tx.get(providersTable, { thing }), ctx);
				if (!row) return null;
				return {
					thing: row.thing,
					workspace: row.workspace,
					ownerPerson: row.ownerPerson,
					harness: row.harness as AcpProviderInfo["harness"],
					machine: row.machine,
					binaryPath: row.binaryPath,
					profileDir: row.profileDir,
					canonicalProfileDir: row.canonicalProfileDir,
					apiKeyToken: row.apiKeyToken,
					info: toProviderInfo(row),
				};
			},
			updateProvider: async ({ thing, binaryPath, apiKeyToken, info }, ctx) => {
				const existing = await self.tx((tx) => tx.get(providersTable, { thing }), ctx);
				if (!existing) {
					throw invalid("args", `acp: provider ${thing} not found`, {
						message: messages.message("errProviderNotFound"),
					});
				}
				const nextBinaryPath = binaryPath ?? existing.binaryPath;
				const nextApiKeyToken = apiKeyToken ?? existing.apiKeyToken;
				const nextData: StoredProviderData = info
					? {
							detectedAgentName: info.detectedAgentName,
							detectedVersion: info.detectedVersion,
							isAntigravity: info.isAntigravity,
							auth: info.auth,
							capabilities: info.capabilities,
							models: info.models,
							modes: info.modes,
							configOptions: info.configOptions,
							updatedAt: info.updatedAt,
						}
					: {
							...existing.data,
							updatedAt: Date.now(),
						};
				const nextRow = {
					...existing,
					binaryPath: nextBinaryPath,
					apiKeyToken: nextApiKeyToken,
					data: nextData,
				};
				await self.tx((tx) => {
					tx.put(providersTable, nextRow);
				}, ctx);
				return toProviderInfo(nextRow);
			},
			deleteProvider: async ({ thing }, ctx) => {
				await self.tx((tx) => {
					tx.delete(providersTable, { thing });
				}, ctx);
				return null;
			},
			createSession: async (args, ctx) => {
				const now = Date.now();
				const data: StoredSessionData = {
					harness: args.harness,
					retryMessage: "",
					error: "",
					model: args.model,
					thoughtLevel: args.thoughtLevel,
					mode: args.mode,
					models: args.models,
					modes: args.modes,
					configOptions: args.configOptions,
					usage: emptyUsageMetrics(),
					capabilities: args.capabilities,
					pendingPermission: null,
					pendingElicitation: null,
					transcript: [],
					updatedAt: now,
				};
				const row = {
					thing: args.thing,
					workspace: args.workspace,
					providerId: args.providerId,
					folder: args.folder,
					acpSessionId: "",
					status: "idle",
					data,
				};
				await self.tx((tx) => {
					tx.put(sessionsTable, row);
				}, ctx);
				return toSessionState(row);
			},
			getSession: async ({ thing }, ctx) => {
				const row = await self.tx((tx) => tx.get(sessionsTable, { thing }), ctx);
				if (!row) return null;
				return {
					thing: row.thing,
					workspace: row.workspace,
					providerId: row.providerId,
					folder: row.folder,
					acpSessionId: row.acpSessionId,
					status: row.status as AcpSessionState["status"],
					session: toSessionState(row),
				};
			},
			saveSession: async ({ thing, session }, ctx) => {
				const existing = await self.tx((tx) => tx.get(sessionsTable, { thing }), ctx);
				if (!existing) {
					throw invalid("args", `acp: session ${thing} not found`);
				}
				const nextRow = {
					...existing,
					acpSessionId: session.acpSessionId,
					status: session.status,
					data: fromSessionState(session),
				};
				await self.tx((tx) => {
					tx.put(sessionsTable, nextRow);
				}, ctx);
				return toSessionState(nextRow);
			},
			updateSessionWorkspace: async ({ thing, workspace }, ctx) => {
				const existing = await self.tx((tx) => tx.get(sessionsTable, { thing }), ctx);
				if (!existing || existing.workspace === workspace) return null;
				await self.tx((tx) => {
					tx.put(sessionsTable, { ...existing, workspace });
				}, ctx);
				return null;
			},
			deleteSession: async ({ thing }, ctx) => {
				await self.tx(async (tx) => {
					tx.delete(sessionsTable, { thing });
					const existing = await tx.page(
						checkpointsTable,
						query(CheckpointsTable).where((r) => eq(r.thing, thing)),
						200,
					);
					for (const cp of existing.items) tx.delete(checkpointsTable, { id: cp.id });
				}, ctx);
				return null;
			},
			addCheckpoint: async (entry, ctx) => {
				await self.tx(async (tx) => {
					tx.put(checkpointsTable, entry);
					const page = await tx.page(
						checkpointsTable,
						query(CheckpointsTable)
							.where((r) => eq(r.thing, entry.thing))
							.orderBy((r) => r.at, "desc"),
						100,
					);
					for (const old of page.items.slice(50)) tx.delete(checkpointsTable, { id: old.id });
				}, ctx);
				return {
					id: entry.id,
					at: entry.at,
					folder: entry.folder,
					treeHash: entry.treeHash,
					headRef: entry.headRef,
					label: entry.label,
				};
			},
			listCheckpoints: async ({ thing, limit }, ctx) => {
				const max = Math.min(100, Math.max(1, limit ?? 30));
				const page = await self.tx(
					(tx) =>
						tx.page(
							checkpointsTable,
							query(CheckpointsTable)
								.where((r) => eq(r.thing, thing))
								.orderBy((r) => r.at, "desc"),
							max,
						),
					ctx,
				);
				return page.items.map(({ id, at, folder, treeHash, headRef, label }) => ({
					id,
					at,
					folder,
					treeHash,
					headRef,
					label,
				}));
			},
			resolveSessionMaker: async ({ sessionId }, ctx) => {
				return await resolveSessionMakerOnServer(sessionId, ctx);
			},
		};
	});
}

/**
 * Resolves the single person maker of a session workspace by inspecting `ShareList` on the server principal:
 * returns the `PersonId` ONLY when there is exactly one direct row (`rowHere === true`) for a person
 * set `by: { kind: "system", as: "maker" }`. Returns `null` otherwise (fail closed).
 */
async function resolveSessionMakerOnServer(sessionId: Static<typeof SessionId>, ctx: Context): Promise<string | null> {
	// Type-narrowing: inside a local server object, `ctx` has `get` on the server principal.
	const fullCtx = ctx as Context & {
		get?: <C extends typeof ShareList>(
			contract: C,
			params: { workspace: typeof sessionId; thing: typeof NO_THING },
		) => Promise<import("@earendil-works/pi-roam/v1").Reference<typeof ShareList>>;
	};
	if (typeof fullCtx.get !== "function") return null;
	let shareList: import("@earendil-works/pi-roam/v1").Reference<typeof ShareList> | undefined;
	try {
		shareList = await fullCtx.get(ShareList, { workspace: sessionId, thing: NO_THING });
		const watch = await shareList.list.watch(ctx);
		try {
			const rows = shareList.list.value.rows;
			// Fail closed for shared sessions: personal Antigravity delegation requires an exclusive
			// single-person session (zero groups, and exactly one person across both direct and inherited roles).
			if (rows.some((row) => row.party.kind === "group")) {
				return null;
			}
			const allPeople = rows.filter((row) => row.party.kind === "person");
			if (allPeople.length !== 1) {
				return null;
			}
			const sole = allPeople[0]!;
			if (!sole.rowHere || sole.party.kind !== "person") {
				return null;
			}
			// Explicit system/maker provenance (non-owner maker's private session).
			if (sole.by.kind === "system" && sole.by.as === "maker") {
				return sole.party.person;
			}
			// Pi Roam 1.10.0 ShareList quirk: when the Pi owner creates an exclusive session,
			// ShareList merges the inherited Pi owner role over the local `system/maker` row,
			// reporting `rowHere: true`, `owner: true`, `by: { kind: "system", as: "owner" }`.
			// Because `allPeople.length === 1`, no other person (direct or inherited) can access this session.
			if (sole.owner && sole.by.kind === "system" && sole.by.as === "owner") {
				return sole.party.person;
			}
			return null;
		} finally {
			await watch.stop();
		}
	} catch {
		return null;
	} finally {
		shareList?.release();
	}
}

/** Default fallback state when a provider row has not loaded yet. */
export function emptyProviderInfo(): AcpProviderInfo {
	return {
		harness: "custom",
		machine: "" as MachineId,
		binaryPath: "",
		profileDir: "",
		ownerPerson: "" as PersonId,
		detectedAgentName: "",
		detectedVersion: "",
		isAntigravity: false,
		auth: {
			status: "unknown",
			method: "",
			detail: "",
			hasApiKey: false,
			updatedAt: 0,
		},
		capabilities: emptyCapabilities(),
		models: [],
		modes: [],
		configOptions: [],
		updatedAt: 0,
	};
}

/** Default fallback state when a session row has not loaded yet. */
export function emptySessionState(providerId = "" as AcpProviderId, folder = ""): AcpSessionState {
	return {
		providerId,
		harness: "custom",
		folder,
		acpSessionId: "",
		status: "idle",
		retryMessage: "",
		error: "",
		model: "",
		thoughtLevel: "",
		mode: "",
		models: [],
		modes: [],
		configOptions: [],
		usage: emptyUsageMetrics(),
		capabilities: emptyCapabilities(),
		pendingPermission: null,
		pendingElicitation: null,
		transcript: [],
		updatedAt: 0,
	};
}

export type AcpSessionIdString = AcpSessionId;
