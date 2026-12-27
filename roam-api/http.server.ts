// Authenticated v1 REST HTTP router for `roam-api` mounted under `/x/roam-api/v1/*`.
// Mandatory security wrapper on every request:
// - Rejects cross-site Fetch Metadata and query-string credentials.
// - Independently validates `Authorization: Bearer piroam_<id>_<secret>` (NEVER falls back to Pi sign-in cookies).
// - Enforces per-key rate limits, strict per-route scopes, `Cache-Control: no-store`, and redacted audit logging.
// - Runs every admitted operation through `ServerRuntime.host.root(..., { principal })` as the issuing Pi owner.

import {
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	epochOf,
	type JsonValue,
	type PersonId,
	type PiRoamPrincipal,
	type Reference,
	RolePlaces,
	SelectionList,
	type SessionId,
	sessionOf,
	type ThingId,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, Machines } from "@earendil-works/pi-roam/v1/environments";
import type { ConversationKey, Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import type { HttpRequest, HttpResponse, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { reconnectMachine } from "@earendil-works/pi-roam/v1/server/environments";
import {
	AgentConversation,
	AgentKind,
	type CompactionSettings,
	type LocationChoice,
	ROOT_MAIN,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import { AcpProviderKind, AcpSessionKind } from "../acp/contract.ts";
import { COLORS, EverySession, MyTriage } from "../ascend/contract.ts";
import {
	extractAcpExportMessages,
	extractPiExportMessages,
	formatTranscriptHtml,
	formatTranscriptMarkdown,
} from "../ascend/export.ts";
import { PullList } from "../ascend/pulls-contract.ts";
import { SessionAutoContinue } from "../auto-continue/contract.ts";
import { AutomationsHub } from "../automations/contract.ts";
import { formatTimestampInZone } from "../automations/schedule.ts";
import { SessionCheckpoints } from "../checkpoints/contract.ts";
import { choiceOf, Presets } from "../composer/presets.ts";
import { type InstaboxMachineInput, InstaboxMachineKind } from "../fleet-instabox/contract.ts";
import { GuardrailsHub, SessionGuardrails } from "../guardrails/contract.ts";
import { SessionStats, StatsHistory } from "../stats/contract.ts";
import { meanTtft, NO_TOTALS, plus, tokensPerSecond } from "../stats/figures.ts";
import { type ApiKeyStore, KeyRateLimiter } from "./keys.server.ts";
import type { LocalBridgeRequest, LocalBridgeResponse } from "./local-bridge.server.ts";
import { type ApiScope, ENDPOINT_CATALOG, SCOPE_SET } from "./scopes.ts";

const JSON_HEADERS = { "cache-control": "no-store" } as const;
const MAX_JSON_BODY_BYTES = 512 * 1024;

function okJson(data: unknown, requestId: string, status = 200): HttpResponse {
	return {
		kind: "json",
		status,
		headers: { ...JSON_HEADERS, "x-request-id": requestId },
		value: { ok: true, data, requestId } as unknown as JsonValue,
	};
}

function errJson(
	status: number,
	code: string,
	message: string,
	requestId: string,
	extraHeaders?: Record<string, string>,
): HttpResponse {
	return {
		kind: "json",
		status,
		headers: { ...JSON_HEADERS, "x-request-id": requestId, ...extraHeaders },
		value: { ok: false, error: { code, message }, requestId },
	};
}

async function readBodyObj(req: HttpRequest): Promise<Record<string, unknown>> {
	const raw = await req.json(MAX_JSON_BODY_BYTES);
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		throw new ApiHttpError(400, "invalid_body", "Expected a JSON object request body.");
	}
	return raw as Record<string, unknown>;
}

class ApiHttpError extends Error {
	readonly status: number;
	readonly code: string;
	constructor(status: number, code: string, message: string) {
		super(message);
		this.status = status;
		this.code = code;
	}
}

async function resolvePiRoot(ctx: Ctx<PiRoamPrincipal>): Promise<WorkspaceId> {
	const things = await ctx.get(Things, {});
	try {
		return await things.pi({}, ctx);
	} finally {
		things.release();
	}
}

async function resolveAgentThingId(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<ThingId | undefined> {
	const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	try {
		const watch = await list.list.watch(ctx);
		try {
			return watch.value.rows[0]?.thing;
		} finally {
			await watch.stop();
		}
	} finally {
		list.release();
	}
}

async function listProjectWorkspaces(
	pi: WorkspaceId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Array<{ id: WorkspaceId; name: string }>> {
	const places = await ctx.get(RolePlaces, {
		under: pi,
		kind: Project.name,
		containers: true,
		makes: "",
		activity: false,
	});
	try {
		const w = await places.list.watch(ctx);
		try {
			return w.value.rows
				.filter((row) => row.workspace !== pi && row.kind === Project.name)
				.map((row) => ({
					id: row.workspace,
					name: row.path.at(-1)?.name ?? "Project",
				}));
		} finally {
			await w.stop();
		}
	} finally {
		places.release();
	}
}

async function findAcpSessionWorkspace(
	thing: ThingId,
	pi: WorkspaceId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<WorkspaceId | undefined> {
	const workspaces: WorkspaceId[] = [pi];
	for (const proj of await listProjectWorkspaces(pi, ctx)) {
		workspaces.push(proj.id);
	}
	for (const ws of workspaces) {
		const list = await ctx.get(ThingsList, { workspace: ws, kind: AcpSessionKind.name, from: "" });
		try {
			const w = await list.list.watch(ctx);
			try {
				if (w.value.rows.some((r) => r.thing === thing)) return ws;
			} finally {
				await w.stop();
			}
		} finally {
			list.release();
		}
	}
	return undefined;
}

type RouteMatchResult = {
	readonly scope: ApiScope;
	readonly run: (ctx: Ctx<PiRoamPrincipal>, req: HttpRequest, verifiedScopes: ReadonlySet<string>) => Promise<unknown>;
};

export type RoamV1Router = {
	readonly handleHttp: (req: HttpRequest, ctx: Context) => Promise<HttpResponse>;
	readonly dispatchLocal: (args: LocalBridgeRequest, ctx: Context) => Promise<LocalBridgeResponse>;
};

export function createV1Router(deps: {
	readonly getRuntime: () => ServerRuntime | undefined;
	readonly getKeyStore: () => Reference<typeof ApiKeyStore>;
	readonly basePath: string;
}): RoamV1Router {
	const limiter = new KeyRateLimiter();
	// Resolve labels with exactly the same provider visibility as GET /models.
	async function visibleModels(ctx: Ctx<PiRoamPrincipal>, workspace: WorkspaceId, queryText = "") {
		const sm = await ctx.get(SessionModels, { workspace, agents: "new" });
		let allowedProviders = new Set<string>();
		try {
			await until(sm.complete, (done) => done === true, ctx).catch(() => {});
			const w = await sm.listed.watch(ctx);
			allowedProviders = new Set(w.value.rows.map((p) => p.provider));
			await w.stop();
		} finally {
			sm.release();
		}
		const rt = deps.getRuntime();
		if (!rt || allowedProviders.size === 0) return [];
		const allRows = await rt.host.root(async (serverCtx) => {
			const ssm = await serverCtx.get(SessionModels, { workspace, agents: "new" });
			try {
				await until(ssm.complete, (done) => done === true, serverCtx).catch(() => {});
				if (!ssm.list) return [];
				return await ssm.list(queryText ? { query: queryText } : {}, serverCtx);
			} finally {
				ssm.release();
			}
		}, ctx);
		return allRows.filter((p) => allowedProviders.has(p.provider));
	}

	const matchRoute = (method: string, subPath: string): RouteMatchResult | null => {
		const clean = subPath.replace(/\/+$/, "") || "/";
		const segs = clean.split("/").filter(Boolean);
		const m = method.toUpperCase();

		// --- Discovery ---
		if (m === "GET" && segs.length === 1 && segs[0] === "capabilities") {
			return {
				scope: "catalog:read",
				run: async (_ctx, _req, scopes) => ({
					version: "v1",
					basePath: deps.basePath,
					scopes: [...scopes].sort(),
					endpoints: ENDPOINT_CATALOG.filter((ep) => scopes.has(ep.scope)),
				}),
			};
		}
		if (m === "GET" && segs.length === 1 && (segs[0] === "workspaces" || segs[0] === "projects")) {
			const projectsOnly = segs[0] === "projects";
			return {
				scope: "catalog:read",
				run: async (ctx) => {
					const pi = await resolvePiRoot(ctx);
					const out: { id: string; name: string; kind: string }[] = projectsOnly
						? []
						: [{ id: pi, name: "Global", kind: "pi" }];
					for (const proj of await listProjectWorkspaces(pi, ctx)) {
						out.push({ id: proj.id, name: proj.name, kind: "project" });
					}
					return out;
				},
			};
		}
		if (m === "GET" && segs.length === 1 && segs[0] === "machines") {
			return {
				scope: "catalog:read",
				run: async (ctx, req) => {
					const pi = await resolvePiRoot(ctx);
					const workspace = (req.query.get("workspace")?.trim() || pi) as WorkspaceId;
					const machines = await ctx.get(Machines, { workspace });
					try {
						const w = await machines.machines.watch(ctx);
						try {
							return w.value.rows.map((r) => ({
								id: r.machine,
								name: r.name,
								sortName: r.sortName,
								access: r.access,
								agentsWork: r.agentsWork,
								status: r.status,
							}));
						} finally {
							await w.stop();
						}
					} finally {
						machines.release();
					}
				},
			};
		}
		if (m === "GET" && segs.length === 1 && segs[0] === "models") {
			return {
				scope: "catalog:read",
				run: async (ctx, req) => {
					const pi = await resolvePiRoot(ctx);
					const workspace = (req.query.get("workspace")?.trim() || pi) as WorkspaceId;
					const providerFilter = (req.query.get("provider") || "").trim().toLowerCase();
					const queryText = (req.query.get("query") || "").trim();
					const allRows = await visibleModels(ctx, workspace, queryText);
					return allRows
						.filter((p) => {
							if (!providerFilter) return true;
							return (
								p.provider.toLowerCase() === providerFilter ||
								p.name.toLowerCase().includes(providerFilter) ||
								p.providerName.toLowerCase().includes(providerFilter)
							);
						})
						.map((p) => ({
							provider: p.provider,
							name: p.name,
							providerName: p.providerName,
							models: p.models.map((row) => ({
								id: row.model,
								name: row.name,
								reasoning: row.reasoning,
								thinkingLevels: row.reasoning
									? ["off", "minimal", "low", "medium", "high", "xhigh", "max"]
									: ["off"],
								contextWindow: row.contextWindow,
								cost: row.cost,
							})),
						}));
				},
			};
		}
		if (m === "GET" && segs.length === 1 && segs[0] === "presets") {
			return {
				scope: "catalog:read",
				run: async (ctx) => {
					const pref = await ctx.get(MyPreferences, { key: Presets.name });
					try {
						const presets = readPreferenceValue(Presets, pref.current.value);
						const rows = await visibleModels(ctx, await resolvePiRoot(ctx)).catch(() => []);
						return presets.map((p) => {
							const choice = choiceOf(p, rows);
							const modelName =
								choice &&
								rows.find((row) => row.provider === choice.provider)?.models.find((m) => m.model === p.model)
									?.name;
							return { ...p, modelName: modelName ?? p.model };
						});
					} finally {
						pref.release();
					}
				},
			};
		}

		// --- Pi Threads ---
		if (m === "GET" && segs.length === 1 && segs[0] === "threads") {
			return {
				scope: "threads:read",
				run: async (ctx, req) => {
					const pi = await resolvePiRoot(ctx);
					const limit = Math.min(200, Math.max(1, Number(req.query.get("limit") || 50) || 50));
					const search = (req.query.get("search") || "").trim().toLowerCase();
					const projectFilter = (req.query.get("project") || req.query.get("projectId") || "").trim();
					const groupFilter = (req.query.get("group") || "").trim();
					const labelFilter = (req.query.get("label") || "").trim().toLowerCase();
					const parentFilter = (req.query.get("parent") || req.query.get("parentId") || "").trim();
					const statusFilter = (req.query.get("status") || "").trim().toLowerCase();
					const sinceMs = Number(req.query.get("sinceMs") || 0) || 0;
					const untilMs = Number(req.query.get("untilMs") || 0) || 0;

					const sel = await ctx.get(SelectionList, {
						workspace: pi,
						selection: EverySession.name,
						screen: "roam-api-list",
					});
					let rows: readonly {
						readonly row: ThingId | WorkspaceId;
						readonly name: string;
						readonly parent: WorkspaceId;
						readonly touchedAt: number;
						readonly attention: "failed" | "needs-you" | "none" | "working";
					}[] = [];
					try {
						const w = await sel.list.watch(ctx);
						try {
							for (let pageIdx = 0; pageIdx < 20 && w.value.moreAfter; pageIdx++) {
								await sel.more(ctx);
							}
							rows = w.value.rows;
						} finally {
							await w.stop();
						}
					} finally {
						sel.release();
					}

					// Enrich with Ascend triage if available.
					let triageBySession = new Map<
						string,
						{
							pinned: boolean;
							unread: boolean;
							settledAt: number;
							snoozedUntil: number;
							group: string;
							parent: string;
						}
					>();
					const labelsBySession = new Map<string, string[]>();
					let groupNameById = new Map<string, string>();
					try {
						const triage = await ctx.get(MyTriage, {});
						try {
							triageBySession = new Map(triage.rows.value.map((r) => [r.session, r]));
							groupNameById = new Map(triage.groups.value.map((g) => [g.id, g.name]));
							for (const l of triage.labels.value) {
								const list = labelsBySession.get(l.session) ?? [];
								list.push(l.label);
								labelsBySession.set(l.session, list);
							}
						} finally {
							triage.release();
						}
					} catch {
						// Ascend optional.
					}

					const now = Date.now();
					const enriched = rows
						.map((r) => {
							const sid = String(r.row);
							const t = triageBySession.get(sid);
							const labels = labelsBySession.get(sid) ?? [];
							const touchedAt = r.touchedAt;
							const settled = (t?.settledAt ?? 0) > 0 && touchedAt <= (t?.settledAt ?? 0);
							const snoozed = (t?.snoozedUntil ?? 0) > now;
							const state =
								r.attention === "working"
									? "working"
									: r.attention === "needs-you" || r.attention === "failed"
										? "needs"
										: settled || snoozed
											? "settled"
											: "idle";
							return {
								id: sid,
								name: r.name,
								project: r.parent,
								touchedAt,
								state,
								pinned: t?.pinned ?? false,
								unread: t?.unread ?? false,
								settled,
								snoozedUntil: t?.snoozedUntil ?? 0,
								group: t?.group ?? "",
								groupName: t?.group ? (groupNameById.get(t.group) ?? "") : "",
								parent: t?.parent ?? "",
								labels,
							};
						})
						.filter((item) => {
							if (projectFilter && item.project !== projectFilter) return false;
							if (
								groupFilter &&
								item.group !== groupFilter &&
								item.groupName.toLowerCase() !== groupFilter.toLowerCase()
							)
								return false;
							if (labelFilter && !item.labels.some((l) => l.toLowerCase() === labelFilter)) return false;
							if (parentFilter && item.parent !== parentFilter) return false;
							if (statusFilter && item.state !== statusFilter) return false;
							if (sinceMs > 0 && item.touchedAt < sinceMs) return false;
							if (untilMs > 0 && item.touchedAt > untilMs) return false;
							if (search && !item.name.toLowerCase().includes(search)) return false;
							return true;
						});

					return { items: enriched.slice(0, limit), total: enriched.length };
				},
			};
		}

		if (m === "POST" && segs.length === 1 && segs[0] === "threads") {
			return {
				scope: "threads:create",
				run: async (ctx, req, scopes) => {
					const body = await readBodyObj(req);
					const pi = await resolvePiRoot(ctx);
					const workspaceRaw =
						typeof body.workspace === "string" && body.workspace.trim()
							? body.workspace.trim()
							: typeof body.workspaceId === "string" && body.workspaceId.trim()
								? body.workspaceId.trim()
								: "";
					const workspace = (workspaceRaw || pi) as WorkspaceId;
					const name =
						typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 120) : "API Thread";

					let modelChoice: ModelChoice | undefined;
					let presetCompactAt: number | undefined;
					if (typeof body.preset === "string" && body.preset.trim()) {
						const pref = await ctx.get(MyPreferences, { key: Presets.name });
						try {
							const all = readPreferenceValue(Presets, pref.current.value);
							const match = all.find(
								(p) => p.alias.toLowerCase() === String(body.preset).trim().replace(/^@/, "").toLowerCase(),
							);
							if (!match) throw new ApiHttpError(404, "preset_not_found", `Unknown preset "${body.preset}".`);
							if (match.provider.startsWith("acp:")) {
								throw new ApiHttpError(
									400,
									"acp_preset_not_native",
									`Preset "${body.preset}" targets an ACP provider; use POST /acp/threads instead.`,
								);
							}
							modelChoice = {
								provider: match.provider as ModelChoice["provider"],
								model: match.model as ModelChoice["model"],
								thinking: match.thinking,
							};
							if (match.compactAt !== undefined) {
								presetCompactAt = match.compactAt;
							}
						} finally {
							pref.release();
						}
					} else if (
						typeof body.provider === "string" &&
						typeof body.model === "string" &&
						body.provider.trim() &&
						body.model.trim()
					) {
						modelChoice = {
							provider: body.provider.trim() as ModelChoice["provider"],
							model: body.model.trim() as ModelChoice["model"],
							thinking: (typeof body.thinking === "string" && body.thinking.trim()
								? body.thinking.trim()
								: "off") as ModelChoice["thinking"],
						};
					}

					const machineRaw =
						typeof body.machine === "string" && body.machine.trim()
							? body.machine.trim()
							: typeof body.machineId === "string" && body.machineId.trim()
								? body.machineId.trim()
								: "";
					let location: LocationChoice | undefined;
					if (machineRaw) {
						location = {
							kind: "folder",
							location: {
								machine: machineRaw as MachineId,
								folder: (typeof body.folder === "string" && body.folder.trim()
									? body.folder.trim()
									: "~") as Location["folder"],
							},
						};
					}

					// Check optional sub-operation scopes BEFORE creating the workspace so a 403 never leaves an orphaned thread.
					if (typeof body.guardrails === "object" && body.guardrails !== null && !scopes.has("guardrails:write")) {
						throw new ApiHttpError(
							403,
							"insufficient_scope",
							"Setting guardrails requires scope guardrails:write.",
						);
					}
					if (
						typeof body.autoContinue === "object" &&
						body.autoContinue !== null &&
						!scopes.has("threads:configure")
					) {
						throw new ApiHttpError(
							403,
							"insufficient_scope",
							"Setting autoContinue requires scope threads:configure.",
						);
					}
					const wantsTriage =
						(typeof body.group === "string" && body.group.trim() !== "") ||
						(Array.isArray(body.labels) && body.labels.length > 0) ||
						(typeof body.parent === "string" && body.parent.trim() !== "") ||
						(typeof body.parentId === "string" && body.parentId.trim() !== "");
					if (wantsTriage && !scopes.has("triage:write")) {
						throw new ApiHttpError(
							403,
							"insufficient_scope",
							"Setting triage metadata requires scope triage:write.",
						);
					}
					if (typeof body.prompt === "string" && body.prompt.trim() !== "" && !scopes.has("prompts:send")) {
						throw new ApiHttpError(
							403,
							"insufficient_scope",
							"Sending initial prompt requires scope prompts:send.",
						);
					}

					const ws = await ctx.get(Workspace, { workspace });
					let sessionId: SessionId;
					try {
						if (!ws.makeWorkspace)
							throw new ApiHttpError(403, "forbidden", "Cannot create sessions in workspace.");
						const made = await ws.makeWorkspace(
							{
								kind: SessionWorkspace.name,
								name,
								input: {
									shared: false,
									...(modelChoice ? { model: modelChoice } : {}),
									...(location ? { location } : {}),
								},
							},
							ctx,
						);
						sessionId = sessionOf(made.workspace);
					} finally {
						ws.release();
					}

					// Optional compaction override from preset or explicit body.
					if (presetCompactAt !== undefined) {
						const agentId = await resolveAgentThingId(sessionId, ctx);
						if (agentId) {
							const agent = await ctx.get(AgentKind.contract, { workspace: sessionId, thing: agentId });
							try {
								let reserveTokens = presetCompactAt;
								if (presetCompactAt > 0 && modelChoice) {
									// `compactAt` is the target active context budget; reserveTokens = contextWindow - target.
									const offered = await visibleModels(ctx, workspace).catch(() => []);
									const provRow = offered.find((r) => r.provider === modelChoice.provider);
									const modelRow = provRow?.models.find((m) => m.model === modelChoice.model);
									if (modelRow && modelRow.contextWindow > presetCompactAt) {
										reserveTokens = Math.max(4_096, modelRow.contextWindow - presetCompactAt);
									}
								}
								await agent.setCompaction?.(
									{
										conversation: ROOT_MAIN,
										compaction: presetCompactAt === 0 ? { enabled: false } : { enabled: true, reserveTokens },
									},
									ctx,
								);
							} finally {
								agent.release();
							}
						}
					}

					// Optional initial guardrails policy.
					if (typeof body.guardrails === "object" && body.guardrails !== null) {
						if (!scopes.has("guardrails:write")) {
							throw new ApiHttpError(
								403,
								"insufficient_scope",
								"Setting guardrails requires scope guardrails:write.",
							);
						}
						const g = body.guardrails as Record<string, unknown>;
						const sg = await ctx.get(SessionGuardrails, { session: sessionId });
						try {
							await sg.setPolicy(
								{
									enabled: g.enabled !== false,
									...(typeof g.presetId === "string" ? { presetId: g.presetId } : {}),
									...(typeof g.locked === "boolean" ? { locked: g.locked } : { locked: true }),
								},
								ctx,
							);
						} finally {
							sg.release();
						}
					}

					// Optional initial auto-continue policy.
					if (typeof body.autoContinue === "object" && body.autoContinue !== null) {
						const ac = body.autoContinue as Record<string, unknown>;
						const sac = await ctx.get(SessionAutoContinue, { session: sessionId });
						try {
							await sac.setPolicy(
								{
									enabled: ac.enabled === true,
									...(typeof ac.maxRetries === "number" ? { maxRetries: ac.maxRetries } : {}),
									...(typeof ac.baseDelaySeconds === "number"
										? { baseDelaySeconds: ac.baseDelaySeconds }
										: {}),
									...(typeof ac.continueOnLength === "boolean"
										? { continueOnLength: ac.continueOnLength }
										: {}),
								},
								ctx,
							);
						} finally {
							sac.release();
						}
					}

					// Optional triage group / labels / parent.
					const parentRaw =
						typeof body.parent === "string"
							? body.parent
							: typeof body.parentId === "string"
								? body.parentId
								: undefined;
					if (typeof body.group === "string" || parentRaw !== undefined || Array.isArray(body.labels)) {
						if (!scopes.has("triage:write")) {
							throw new ApiHttpError(
								403,
								"insufficient_scope",
								"Setting group/labels/parent requires scope triage:write.",
							);
						}
						const triage = await ctx.get(MyTriage, {});
						try {
							if (typeof body.group === "string" || parentRaw !== undefined) {
								await triage.set(
									{
										session: sessionId,
										...(typeof body.group === "string" ? { group: body.group } : {}),
										...(parentRaw !== undefined ? { parent: parentRaw } : {}),
									},
									ctx,
								);
							}
							if (Array.isArray(body.labels)) {
								await triage.setLabels({ session: sessionId, labels: body.labels.map(String) }, ctx);
							}
						} finally {
							triage.release();
						}
					}

					// Optional initial prompt.
					if (typeof body.prompt === "string" && body.prompt.trim() !== "") {
						if (!scopes.has("prompts:send")) {
							throw new ApiHttpError(
								403,
								"insufficient_scope",
								"Sending an initial prompt requires scope prompts:send.",
							);
						}
						const conv = await ctx.get(AgentConversation, { session: sessionId, conversation: ROOT_MAIN });
						try {
							await conv.submit?.(
								{
									parts: [body.prompt.trim()],
									whenBusy: "followUp",
									requestId:
										typeof body.requestId === "string" && body.requestId.trim()
											? body.requestId.trim()
											: uuidv7(),
								},
								ctx,
							);
						} finally {
							conv.release();
						}
					}

					return { id: sessionId, name, workspace, model: modelChoice ?? null };
				},
			};
		}

		// --- Single Pi Thread Routes: /threads/:id/... ---
		if (segs[0] === "threads" && segs.length >= 2) {
			const sid = segs[1]! as SessionId;

			if (m === "GET" && segs.length === 2) {
				return {
					scope: "threads:read",
					run: async (ctx) => {
						const ws = await ctx.get(Workspace, { workspace: sid });
						const name = ws.info.value.name;
						ws.release();
						const agentId = await resolveAgentThingId(sid, ctx);
						let model: ModelChoice | null = null;
						let location: Location | null = null;
						let main: ConversationKey | null = null;
						let conversations: unknown[] = [];
						if (agentId) {
							const agent = await ctx.get(AgentKind.contract, { workspace: sid, thing: agentId });
							try {
								model = agent.model.value;
								location = agent.location.value;
								main = agent.main.value;
								const w = await agent.conversations.watch(ctx);
								conversations = w.value.rows;
								await w.stop();
							} finally {
								agent.release();
							}
						}
						return { id: sid, name, model, location, main, conversations };
					},
				};
			}

			if (m === "PATCH" && segs.length === 2) {
				return {
					scope: "threads:configure",
					run: async (ctx, req) => {
						const body = await readBodyObj(req);
						if (typeof body.name !== "string" || !body.name.trim()) {
							throw new ApiHttpError(400, "invalid_args", "name is required.");
						}
						const ws = await ctx.get(Workspace, { workspace: sid });
						try {
							await ws.setName?.({ name: body.name.trim().slice(0, 120) }, ctx);
						} finally {
							ws.release();
						}
						return { id: sid, name: body.name.trim().slice(0, 120) };
					},
				};
			}

			if (m === "GET" && segs.length === 3 && segs[2] === "status") {
				return {
					scope: "threads:read",
					run: async (ctx) => {
						const agentId = await resolveAgentThingId(sid, ctx);
						if (!agentId) return { id: sid, status: "unknown", conversations: [] };
						const agent = await ctx.get(AgentKind.contract, { workspace: sid, thing: agentId });
						try {
							const w = await agent.conversations.watch(ctx);
							const rows = w.value.rows;
							await w.stop();
							const mainKey = agent.main.value ?? ROOT_MAIN;
							const mainRow = rows.find((r) => r.conversation === mainKey) ?? rows[0];
							return { id: sid, main: mainKey, run: mainRow?.run ?? null, conversations: rows };
						} finally {
							agent.release();
						}
					},
				};
			}

			if (m === "GET" && segs.length === 3 && segs[2] === "events") {
				return {
					scope: "threads:read",
					run: async (ctx, req) => {
						const waitMs = Math.min(25_000, Math.max(0, Number(req.query.get("waitMs") || 0) || 0));
						const prevCursor = req.query.get("cursor") || "";
						const agentId = await resolveAgentThingId(sid, ctx);
						if (!agentId) return { id: sid, cursor: "", run: null };
						const agent = await ctx.get(AgentKind.contract, { workspace: sid, thing: agentId });
						try {
							const deadline = Date.now() + waitMs;
							for (;;) {
								const w = await agent.conversations.watch(ctx);
								const rows = w.value.rows;
								await w.stop();
								const mainKey = agent.main.value ?? ROOT_MAIN;
								const mainRow = rows.find((r) => r.conversation === mainKey) ?? rows[0];
								const cursor = JSON.stringify(mainRow?.run ?? null);
								if (cursor !== prevCursor || Date.now() >= deadline) {
									return { id: sid, cursor, run: mainRow?.run ?? null };
								}
								await new Promise((r) => setTimeout(r, 500));
							}
						} finally {
							agent.release();
						}
					},
				};
			}

			if (m === "GET" && segs.length === 3 && segs[2] === "transcript") {
				return {
					scope: "transcripts:read",
					run: async (ctx, req) => {
						const convKey = (req.query.get("conversation")?.trim() || ROOT_MAIN) as ConversationKey;
						const limit = Math.min(100, Math.max(1, Number(req.query.get("limit") || 50) || 50));
						const order = req.query.get("order") === "ascending" ? "ascending" : "descending";
						const conv = await ctx.get(AgentConversation, { session: sid, conversation: convKey });
						try {
							if (!conv.entries) throw new ApiHttpError(403, "forbidden", "Cannot read transcript.");
							return await conv.entries({ order, limit }, ctx);
						} finally {
							conv.release();
						}
					},
				};
			}

			if (m === "GET" && segs.length === 3 && segs[2] === "export") {
				return {
					scope: "transcripts:read",
					run: async (ctx, req) => {
						const format = req.query.get("format") === "html" ? "html" : "md";
						const ws = await ctx.get(Workspace, { workspace: sid });
						const title = ws.info.value.name || sid;
						ws.release();
						const conv = await ctx.get(AgentConversation, { session: sid, conversation: ROOT_MAIN });
						try {
							if (!conv.entries) throw new ApiHttpError(403, "forbidden", "Cannot read transcript.");
							const items: unknown[] = [];
							let minEntry: number | undefined;
							for (let p = 0; p < 10; p++) {
								const page = await conv.entries(
									{
										order: "ascending",
										limit: 100,
										...(minEntry !== undefined ? { minEntry: minEntry as never } : {}),
									},
									ctx,
								);
								items.push(...page.items);
								if (!page.more || page.items.length === 0) break;
								const last = page.items.at(-1) as { id?: number; entry?: number } | undefined;
								const nextId =
									typeof last?.id === "number"
										? last.id + 1
										: typeof last?.entry === "number"
											? last.entry + 1
											: undefined;
								if (nextId === undefined) break;
								minEntry = nextId;
							}
							const msgs = extractPiExportMessages(items);
							return {
								format,
								title,
								messageCount: msgs.length,
								content:
									format === "html"
										? formatTranscriptHtml(title, msgs)
										: formatTranscriptMarkdown(title, msgs),
							};
						} finally {
							conv.release();
						}
					},
				};
			}

			if (m === "POST" && segs.length === 3 && segs[2] === "prompts") {
				return {
					scope: "prompts:send",
					run: async (ctx, req) => {
						const body = await readBodyObj(req);
						const rawText =
							typeof body.text === "string" ? body.text : typeof body.prompt === "string" ? body.prompt : "";
						const text = rawText.trim();
						if (!text) throw new ApiHttpError(400, "invalid_args", "prompt (or text) is required.");
						const convKey = (
							typeof body.conversation === "string" && body.conversation.trim()
								? body.conversation.trim()
								: ROOT_MAIN
						) as ConversationKey;
						const mode = body.whenBusy ?? body.delivery;
						const whenBusy = mode === "steer" ? "steer" : "followUp";
						const requestId =
							typeof body.requestId === "string" && body.requestId.trim() ? body.requestId.trim() : uuidv7();
						const conv = await ctx.get(AgentConversation, { session: sid, conversation: convKey });
						try {
							if (!conv.submit) throw new ApiHttpError(403, "forbidden", "Cannot send to this session.");
							await conv.submit({ parts: [text], whenBusy, requestId }, ctx);
							return { ok: true, session: sid, conversation: convKey, requestId, whenBusy };
						} finally {
							conv.release();
						}
					},
				};
			}

			if (m === "POST" && segs.length === 3 && segs[2] === "stop") {
				return {
					scope: "runs:stop",
					run: async (ctx, req) => {
						const convKey = (req.query.get("conversation")?.trim() || ROOT_MAIN) as ConversationKey;
						const conv = await ctx.get(AgentConversation, { session: sid, conversation: convKey });
						try {
							if (!conv.abort) throw new ApiHttpError(403, "forbidden", "Cannot stop this session.");
							await conv.abort(ctx);
							return { ok: true, session: sid, conversation: convKey };
						} finally {
							conv.release();
						}
					},
				};
			}

			if (m === "PUT" && segs.length === 3 && segs[2] === "model") {
				return {
					scope: "threads:configure",
					run: async (ctx, req) => {
						const body = await readBodyObj(req);
						if (
							typeof body.provider !== "string" ||
							typeof body.model !== "string" ||
							!body.provider.trim() ||
							!body.model.trim()
						) {
							throw new ApiHttpError(400, "invalid_args", "provider and model are required.");
						}
						const model: ModelChoice = {
							provider: body.provider.trim() as ModelChoice["provider"],
							model: body.model.trim() as ModelChoice["model"],
							thinking: (typeof body.thinking === "string" && body.thinking.trim()
								? body.thinking.trim()
								: "off") as ModelChoice["thinking"],
						};
						const conversation =
							typeof body.conversation === "string" && body.conversation.trim()
								? (body.conversation.trim() as ConversationKey)
								: undefined;
						const agentId = await resolveAgentThingId(sid, ctx);
						if (!agentId) throw new ApiHttpError(404, "not_found", "Session agent not found.");
						const agent = await ctx.get(AgentKind.contract, { workspace: sid, thing: agentId });
						try {
							if (!agent.setModel) throw new ApiHttpError(403, "forbidden", "Cannot configure model.");
							await agent.setModel({ ...(conversation ? { conversation } : {}), model }, ctx);
							return { id: sid, model };
						} finally {
							agent.release();
						}
					},
				};
			}

			if (m === "PUT" && segs.length === 3 && segs[2] === "location") {
				return {
					scope: "threads:configure",
					run: async (ctx, req) => {
						const body = await readBodyObj(req);
						if (
							typeof body.machine !== "string" ||
							typeof body.folder !== "string" ||
							!body.machine.trim() ||
							!body.folder.trim()
						) {
							throw new ApiHttpError(400, "invalid_args", "machine and folder are required.");
						}
						const agentId = await resolveAgentThingId(sid, ctx);
						if (!agentId) throw new ApiHttpError(404, "not_found", "Session agent not found.");
						const agent = await ctx.get(AgentKind.contract, { workspace: sid, thing: agentId });
						try {
							if (!agent.moveLocation) throw new ApiHttpError(403, "forbidden", "Cannot change location.");
							const moved = await agent.moveLocation(
								{ location: { machine: body.machine.trim() as MachineId, folder: body.folder.trim() } },
								ctx,
							);
							return { id: sid, location: moved };
						} finally {
							agent.release();
						}
					},
				};
			}

			if (m === "PUT" && segs.length === 3 && segs[2] === "compaction") {
				return {
					scope: "threads:configure",
					run: async (ctx, req) => {
						const body = await readBodyObj(req);
						const convKey = (
							typeof body.conversation === "string" && body.conversation.trim()
								? body.conversation.trim()
								: ROOT_MAIN
						) as ConversationKey;
						const compaction: CompactionSettings | null =
							body.compaction === null
								? null
								: {
										...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
										...(typeof body.reserveTokens === "number" ? { reserveTokens: body.reserveTokens } : {}),
										...(typeof body.keepRecentTokens === "number"
											? { keepRecentTokens: body.keepRecentTokens }
											: {}),
									};
						const agentId = await resolveAgentThingId(sid, ctx);
						if (!agentId) throw new ApiHttpError(404, "not_found", "Session agent not found.");
						const agent = await ctx.get(AgentKind.contract, { workspace: sid, thing: agentId });
						try {
							if (!agent.setCompaction) throw new ApiHttpError(403, "forbidden", "Cannot set compaction.");
							await agent.setCompaction({ conversation: convKey, compaction }, ctx);
							return { id: sid, conversation: convKey, compaction };
						} finally {
							agent.release();
						}
					},
				};
			}

			if (m === "POST" && segs.length === 3 && segs[2] === "compact") {
				return {
					scope: "threads:configure",
					run: async (ctx, req) => {
						const body = await readBodyObj(req).catch(() => ({}) as Record<string, unknown>);
						const convKey = (
							typeof body.conversation === "string" && body.conversation.trim()
								? body.conversation.trim()
								: ROOT_MAIN
						) as ConversationKey;
						const conv = await ctx.get(AgentConversation, { session: sid, conversation: convKey });
						try {
							if (!conv.compact) throw new ApiHttpError(403, "forbidden", "Cannot trigger compaction.");
							await conv.compact(
								{
									...(typeof body.instructions === "string" && body.instructions.trim()
										? { instructions: body.instructions.trim() }
										: {}),
								},
								ctx,
							);
							return { ok: true, id: sid, conversation: convKey };
						} finally {
							conv.release();
						}
					},
				};
			}

			if (m === "GET" && segs.length === 3 && segs[2] === "auto-continue") {
				return {
					scope: "threads:read",
					run: async (ctx) => {
						const sac = await ctx.get(SessionAutoContinue, { session: sid });
						try {
							return sac.policy.value;
						} finally {
							sac.release();
						}
					},
				};
			}
			if (m === "PUT" && segs.length === 3 && segs[2] === "auto-continue") {
				return {
					scope: "threads:configure",
					run: async (ctx, req) => {
						const body = await readBodyObj(req);
						const sac = await ctx.get(SessionAutoContinue, { session: sid });
						try {
							return await sac.setPolicy(
								{
									...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
									...(typeof body.maxRetries === "number" ? { maxRetries: body.maxRetries } : {}),
									...(typeof body.baseDelaySeconds === "number"
										? { baseDelaySeconds: body.baseDelaySeconds }
										: {}),
									...(typeof body.continueOnLength === "boolean"
										? { continueOnLength: body.continueOnLength }
										: {}),
								},
								ctx,
							);
						} finally {
							sac.release();
						}
					},
				};
			}

			if (m === "GET" && segs.length === 3 && segs[2] === "guardrails") {
				return {
					scope: "guardrails:read",
					run: async (ctx) => {
						const sg = await ctx.get(SessionGuardrails, { session: sid });
						try {
							return { policy: sg.policy.value, effectiveRules: sg.effectiveRules.value };
						} finally {
							sg.release();
						}
					},
				};
			}
			if (m === "PUT" && segs.length === 3 && segs[2] === "guardrails") {
				return {
					scope: "guardrails:write",
					run: async (ctx, req) => {
						const body = await readBodyObj(req);
						const sg = await ctx.get(SessionGuardrails, { session: sid });
						try {
							return await sg.setPolicy(
								{
									enabled: body.enabled === true,
									...(typeof body.presetId === "string" ? { presetId: body.presetId } : {}),
									...(Array.isArray(body.customRules) ? { customRules: body.customRules as never } : {}),
									...(typeof body.locked === "boolean" ? { locked: body.locked } : {}),
								},
								ctx,
							);
						} finally {
							sg.release();
						}
					},
				};
			}

			if (m === "GET" && segs.length === 3 && segs[2] === "checkpoints") {
				return {
					scope: "checkpoints:read",
					run: async (ctx, req) => {
						const limit = Math.min(100, Math.max(1, Number(req.query.get("limit") || 30) || 30));
						const sc = await ctx.get(SessionCheckpoints, { session: sid });
						try {
							return await sc.list({ limit }, ctx);
						} finally {
							sc.release();
						}
					},
				};
			}

			if (m === "GET" && segs.length === 3 && segs[2] === "pulls") {
				return {
					scope: "pulls:read",
					run: async (ctx) => {
						const pl = await ctx.get(PullList, {});
						try {
							return await pl.list({ sessions: [sid] }, ctx);
						} finally {
							pl.release();
						}
					},
				};
			}

			if (m === "GET" && segs.length === 3 && segs[2] === "stats") {
				return {
					scope: "stats:read",
					run: async (ctx) => {
						const st = await ctx.get(SessionStats, { session: sid });
						try {
							const w = await st.responses.watch(ctx);
							const rows = w.value.rows;
							await w.stop();
							let totals = NO_TOTALS;
							for (const row of rows) totals = plus(totals, row);
							return {
								session: sid,
								responses: rows.length,
								totals,
								meanTtftMs: meanTtft(totals) ?? null,
								tokensPerSecond: tokensPerSecond(totals) ?? null,
							};
						} finally {
							st.release();
						}
					},
				};
			}

			// --- Thread Triage mutations: /threads/:id/triage/{group,labels,settled,snooze,pinned,unread,parent} ---
			if (segs.length === 4 && segs[2] === "triage") {
				const sub = segs[3]!;
				if (m === "PUT" && sub === "group") {
					return {
						scope: "triage:write",
						run: async (ctx, req) => {
							const body = await readBodyObj(req);
							const raw = body.group !== undefined ? body.group : body.groupId;
							const group = raw === null || raw === undefined ? "" : String(raw);
							const triage = await ctx.get(MyTriage, {});
							try {
								await triage.set({ session: sid, group }, ctx);
								return { id: sid, group };
							} finally {
								triage.release();
							}
						},
					};
				}
				if (m === "PATCH" && sub === "labels") {
					return {
						scope: "triage:write",
						run: async (ctx, req) => {
							const body = await readBodyObj(req);
							const triage = await ctx.get(MyTriage, {});
							try {
								const existing = triage.labels.value.filter((l) => l.session === sid).map((l) => l.label);
								let next: string[];
								if (Array.isArray(body.set)) {
									next = body.set.map(String);
								} else {
									const add = Array.isArray(body.add) ? body.add.map(String) : [];
									const remove = new Set(
										Array.isArray(body.remove) ? body.remove.map((s) => String(s).toLowerCase()) : [],
									);
									next = [...existing.filter((l) => !remove.has(l.toLowerCase())), ...add];
								}
								await triage.setLabels({ session: sid, labels: next }, ctx);
								return { id: sid, labels: [...new Set(next.map((l) => l.trim()).filter(Boolean))] };
							} finally {
								triage.release();
							}
						},
					};
				}
				if (m === "PUT" && sub === "settled") {
					return {
						scope: "triage:write",
						run: async (ctx, req) => {
							const body = await readBodyObj(req);
							const settled = body.settled !== false;
							const triage = await ctx.get(MyTriage, {});
							try {
								await triage.set({ session: sid, settled }, ctx);
								return { id: sid, settled };
							} finally {
								triage.release();
							}
						},
					};
				}
				if (m === "PUT" && sub === "snooze") {
					return {
						scope: "triage:write",
						run: async (ctx, req) => {
							const body = await readBodyObj(req);
							const untilMs = typeof body.until === "number" && body.until > 0 ? Math.round(body.until) : 0;
							const triage = await ctx.get(MyTriage, {});
							try {
								await triage.set({ session: sid, snoozedUntil: untilMs, settled: false }, ctx);
								return { id: sid, snoozedUntil: untilMs };
							} finally {
								triage.release();
							}
						},
					};
				}
				if (m === "PUT" && sub === "pinned") {
					return {
						scope: "triage:write",
						run: async (ctx, req) => {
							const body = await readBodyObj(req);
							const pinned = body.pinned !== false;
							const triage = await ctx.get(MyTriage, {});
							try {
								await triage.set({ session: sid, pinned }, ctx);
								return { id: sid, pinned };
							} finally {
								triage.release();
							}
						},
					};
				}
				if (m === "PUT" && sub === "unread") {
					return {
						scope: "triage:write",
						run: async (ctx, req) => {
							const body = await readBodyObj(req);
							const unread = body.unread !== false;
							const triage = await ctx.get(MyTriage, {});
							try {
								await triage.set({ session: sid, unread }, ctx);
								return { id: sid, unread };
							} finally {
								triage.release();
							}
						},
					};
				}
				if (m === "PUT" && sub === "parent") {
					return {
						scope: "triage:write",
						run: async (ctx, req) => {
							const body = await readBodyObj(req);
							const raw = body.parent !== undefined ? body.parent : body.parentId;
							const parent = raw === null || raw === undefined ? "" : String(raw);
							const triage = await ctx.get(MyTriage, {});
							try {
								await triage.set({ session: sid, parent }, ctx);
								return { id: sid, parent };
							} finally {
								triage.release();
							}
						},
					};
				}
			}
		}

		// --- Groups & Labels Catalog ---
		if (segs[0] === "triage" && segs[1] === "groups") {
			if (m === "GET" && segs.length === 2) {
				return {
					scope: "triage:read",
					run: async (ctx) => {
						const triage = await ctx.get(MyTriage, {});
						try {
							return triage.groups.value;
						} finally {
							triage.release();
						}
					},
				};
			}
			if (m === "POST" && segs.length === 2) {
				return {
					scope: "triage:write",
					run: async (ctx, req) => {
						const body = await readBodyObj(req);
						if (typeof body.name !== "string" || !body.name.trim()) {
							throw new ApiHttpError(400, "invalid_args", "group name is required.");
						}
						const color = (COLORS as readonly string[]).includes(String(body.color))
							? (String(body.color) as (typeof COLORS)[number])
							: "blue";
						const triage = await ctx.get(MyTriage, {});
						try {
							const made = await triage.saveGroup({ name: body.name.trim(), color }, ctx);
							return { id: made.id, name: body.name.trim(), color };
						} finally {
							triage.release();
						}
					},
				};
			}
			if (m === "PATCH" && segs.length === 3) {
				const gid = segs[2]!;
				return {
					scope: "triage:write",
					run: async (ctx, req) => {
						const body = await readBodyObj(req);
						const triage = await ctx.get(MyTriage, {});
						try {
							const existing = triage.groups.value.find((g) => g.id === gid);
							if (!existing) throw new ApiHttpError(404, "not_found", `Unknown group "${gid}".`);
							const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : existing.name;
							const color = (COLORS as readonly string[]).includes(String(body.color))
								? (String(body.color) as (typeof COLORS)[number])
								: existing.color;
							await triage.saveGroup({ id: gid, name, color }, ctx);
							return { id: gid, name, color };
						} finally {
							triage.release();
						}
					},
				};
			}
			if (m === "DELETE" && segs.length === 3) {
				const gid = segs[2]!;
				return {
					scope: "triage:write",
					run: async (ctx) => {
						const triage = await ctx.get(MyTriage, {});
						try {
							await triage.dropGroup({ id: gid }, ctx);
							return { ok: true, id: gid };
						} finally {
							triage.release();
						}
					},
				};
			}
		}
		if (m === "GET" && segs.length === 2 && segs[0] === "triage" && segs[1] === "labels") {
			return {
				scope: "triage:read",
				run: async (ctx) => {
					const triage = await ctx.get(MyTriage, {});
					try {
						const counts = new Map<string, number>();
						for (const row of triage.labels.value) {
							counts.set(row.label, (counts.get(row.label) ?? 0) + 1);
						}
						return [...counts.entries()]
							.map(([label, count]) => ({ label, count }))
							.sort((a, b) => a.label.localeCompare(b.label));
					} finally {
						triage.release();
					}
				},
			};
		}

		// --- ACP Providers & Threads (Antigravity & Mistral Vibe) ---
		if (segs[0] === "acp") {
			if (m === "GET" && segs.length === 2 && segs[1] === "providers") {
				return {
					scope: "acp:read",
					run: async (ctx) => {
						const pi = await resolvePiRoot(ctx);
						const list = await ctx.get(ThingsList, { workspace: pi, kind: AcpProviderKind.name, from: "" });
						let rows: readonly { readonly thing: ThingId; readonly name: string }[] = [];
						try {
							const w = await list.list.watch(ctx);
							rows = w.value.rows;
							await w.stop();
						} finally {
							list.release();
						}
						return await Promise.all(
							rows.map(async (r) => {
								const prov = await ctx.get(AcpProviderKind.contract, { workspace: pi, thing: r.thing });
								try {
									const info = prov.info?.value;
									if (!info)
										return {
											id: r.thing,
											name: r.name,
											authStatus: "unknown",
											models: [],
											modes: [],
											configOptions: [],
										};
									return {
										id: r.thing,
										name: r.name,
										harness: info.harness,
										detectedAgentName: info.detectedAgentName,
										detectedVersion: info.detectedVersion,
										authStatus: info.auth.status,
										models: info.models,
										modes: info.modes,
										configOptions: info.configOptions,
									};
								} finally {
									prov.release();
								}
							}),
						);
					},
				};
			}
			if (m === "GET" && segs.length === 2 && segs[1] === "threads") {
				return {
					scope: "acp:read",
					run: async (ctx) => {
						const pi = await resolvePiRoot(ctx);
						const workspaces: WorkspaceId[] = [pi];
						const projList = await ctx.get(ThingsList, { workspace: pi, kind: Project.name, from: "" });
						try {
							const w = await projList.list.watch(ctx);
							for (const row of w.value.rows) workspaces.push(row.thing as unknown as WorkspaceId);
							await w.stop();
						} finally {
							projList.release();
						}
						const out: unknown[] = [];
						for (const ws of workspaces) {
							const list = await ctx.get(ThingsList, { workspace: ws, kind: AcpSessionKind.name, from: "" });
							let rows: readonly { readonly thing: ThingId; readonly name: string }[] = [];
							try {
								const w = await list.list.watch(ctx);
								rows = w.value.rows;
								await w.stop();
							} finally {
								list.release();
							}
							for (const r of rows) {
								const sess = await ctx.get(AcpSessionKind.contract, { workspace: ws, thing: r.thing });
								try {
									const s = sess.session?.value;
									if (!s) continue;
									out.push({
										id: r.thing,
										name: r.name,
										workspace: ws,
										providerId: s.providerId,
										harness: s.harness,
										folder: s.folder,
										status: s.status,
										model: s.model,
										thoughtLevel: s.thoughtLevel,
										mode: s.mode,
										usage: s.usage,
										updatedAt: s.updatedAt,
									});
								} finally {
									sess.release();
								}
							}
						}
						return out;
					},
				};
			}
			if (m === "POST" && segs.length === 2 && segs[1] === "threads") {
				return {
					scope: "acp:operate",
					run: async (ctx, req) => {
						const body = await readBodyObj(req);
						if (
							typeof body.providerId !== "string" ||
							!body.providerId.trim() ||
							typeof body.folder !== "string" ||
							!body.folder.trim()
						) {
							throw new ApiHttpError(400, "invalid_args", "providerId and folder are required.");
						}
						const pi = await resolvePiRoot(ctx);
						const workspace = (
							typeof body.workspace === "string" && body.workspace.trim() ? body.workspace.trim() : pi
						) as WorkspaceId;
						const name =
							typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 120) : "ACP Thread";

						const ws = await ctx.get(Workspace, { workspace });
						let thingId: ThingId;
						try {
							if (!ws.makeThing)
								throw new ApiHttpError(403, "forbidden", "Cannot create ACP session in workspace.");
							const made = await ws.makeThing(
								{
									kind: AcpSessionKind.name,
									name,
									input: {
										providerId: body.providerId.trim() as import("../acp/contract.ts").AcpProviderId,
										folder: body.folder.trim(),
										...(typeof body.model === "string" && body.model.trim()
											? { model: body.model.trim() }
											: {}),
										...(typeof body.thoughtLevel === "string" && body.thoughtLevel.trim()
											? { thoughtLevel: body.thoughtLevel.trim() }
											: {}),
										...(typeof body.mode === "string" && body.mode.trim() ? { mode: body.mode.trim() } : {}),
									},
								},
								ctx,
							);
							thingId = made.thing;
						} finally {
							ws.release();
						}
						if (typeof body.prompt === "string" && body.prompt.trim()) {
							const sess = await ctx.get(AcpSessionKind.contract, { workspace, thing: thingId });
							try {
								await sess.prompt?.({ text: body.prompt.trim() }, ctx);
							} finally {
								sess.release();
							}
						}
						return { id: thingId, workspace, name };
					},
				};
			}
			if (segs[1] === "threads" && segs.length >= 3) {
				const thing = segs[2]! as ThingId;
				const resolveWs = async (ctx: Ctx<PiRoamPrincipal>, req: HttpRequest): Promise<WorkspaceId> => {
					const explicit = req.query.get("workspace")?.trim();
					if (explicit) return explicit as WorkspaceId;
					const pi = await resolvePiRoot(ctx);
					const found = await findAcpSessionWorkspace(thing, pi, ctx);
					if (!found) throw new ApiHttpError(404, "not_found", `ACP session "${thing}" not found.`);
					return found;
				};

				if (m === "GET" && segs.length === 3) {
					return {
						scope: "acp:read",
						run: async (ctx, req) => {
							const ws = await resolveWs(ctx, req);
							const sess = await ctx.get(AcpSessionKind.contract, { workspace: ws, thing });
							try {
								const s = sess.session?.value;
								if (!s) throw new ApiHttpError(403, "forbidden", "Cannot read ACP session.");
								return { id: thing, workspace: ws, session: s };
							} finally {
								sess.release();
							}
						},
					};
				}
				if (m === "GET" && segs.length === 4 && segs[3] === "export") {
					return {
						scope: "acp:read",
						run: async (ctx, req) => {
							const format = req.query.get("format") === "html" ? "html" : "md";
							const ws = await resolveWs(ctx, req);
							const sess = await ctx.get(AcpSessionKind.contract, { workspace: ws, thing });
							try {
								const s = sess.session?.value;
								if (!s) throw new ApiHttpError(403, "forbidden", "Cannot read ACP session.");
								const msgs = extractAcpExportMessages(s.transcript);
								return {
									format,
									messageCount: msgs.length,
									content:
										format === "html"
											? formatTranscriptHtml(`ACP ${thing}`, msgs)
											: formatTranscriptMarkdown(`ACP ${thing}`, msgs),
								};
							} finally {
								sess.release();
							}
						},
					};
				}
				if (m === "POST" && segs.length === 4 && segs[3] === "prompts") {
					return {
						scope: "acp:operate",
						run: async (ctx, req) => {
							const body = await readBodyObj(req);
							const rawText =
								typeof body.text === "string" ? body.text : typeof body.prompt === "string" ? body.prompt : "";
							const text = rawText.trim();
							if (!text) throw new ApiHttpError(400, "invalid_args", "prompt (or text) is required.");
							const ws = await resolveWs(ctx, req);
							const sess = await ctx.get(AcpSessionKind.contract, { workspace: ws, thing });
							try {
								if (!sess.prompt) throw new ApiHttpError(403, "forbidden", "Cannot prompt this ACP session.");
								return await sess.prompt({ text }, ctx);
							} finally {
								sess.release();
							}
						},
					};
				}
				if (m === "POST" && segs.length === 4 && segs[3] === "stop") {
					return {
						scope: "acp:operate",
						run: async (ctx, req) => {
							const ws = await resolveWs(ctx, req);
							const sess = await ctx.get(AcpSessionKind.contract, { workspace: ws, thing });
							try {
								if (!sess.cancel) throw new ApiHttpError(403, "forbidden", "Cannot cancel this ACP session.");
								return await sess.cancel({}, ctx);
							} finally {
								sess.release();
							}
						},
					};
				}
				if (m === "POST" && segs.length === 4 && segs[3] === "resume") {
					return {
						scope: "acp:operate",
						run: async (ctx, req) => {
							const ws = await resolveWs(ctx, req);
							const sess = await ctx.get(AcpSessionKind.contract, { workspace: ws, thing });
							try {
								if (!sess.resume) throw new ApiHttpError(403, "forbidden", "Cannot resume this ACP session.");
								return await sess.resume({}, ctx);
							} finally {
								sess.release();
							}
						},
					};
				}
				if (m === "POST" && segs.length === 4 && segs[3] === "fork") {
					return {
						scope: "acp:operate",
						run: async (ctx, req) => {
							const ws = await resolveWs(ctx, req);
							const sess = await ctx.get(AcpSessionKind.contract, { workspace: ws, thing });
							try {
								if (!sess.fork) throw new ApiHttpError(403, "forbidden", "Cannot fork this ACP session.");
								return await sess.fork({}, ctx);
							} finally {
								sess.release();
							}
						},
					};
				}
				if (m === "PUT" && segs.length === 4 && segs[3] === "config") {
					return {
						scope: "acp:operate",
						run: async (ctx, req) => {
							const body = await readBodyObj(req);
							const ws = await resolveWs(ctx, req);
							const sess = await ctx.get(AcpSessionKind.contract, { workspace: ws, thing });
							try {
								let state = sess.session?.value;
								if (!state) throw new ApiHttpError(403, "forbidden", "Cannot configure ACP session.");
								if (typeof body.model === "string" && body.model.trim() && sess.setModel) {
									state = await sess.setModel({ model: body.model.trim() }, ctx);
								}
								if (typeof body.mode === "string" && body.mode.trim() && sess.setMode) {
									state = await sess.setMode({ mode: body.mode.trim() }, ctx);
								}
								if (typeof body.thoughtLevel === "string" && body.thoughtLevel.trim() && sess.setOption) {
									const thoughtOpt = state.configOptions.find(
										(o) => o.category === "thought_level" || /thought|reason/i.test(o.id),
									);
									state = await sess.setOption(
										{ configId: thoughtOpt?.id ?? "thought_level", value: body.thoughtLevel.trim() },
										ctx,
									);
								}
								if (typeof body.configId === "string" && typeof body.value === "string" && sess.setOption) {
									state = await sess.setOption({ configId: body.configId, value: body.value }, ctx);
								}
								return state;
							} finally {
								sess.release();
							}
						},
					};
				}
			}
		}

		// --- Automations ---
		if (segs[0] === "automations") {
			if (m === "GET" && segs.length === 1) {
				return {
					scope: "automations:read",
					run: async (ctx) => {
						const hub = await ctx.get(AutomationsHub, {});
						try {
							return hub.tasks.value.map((t) => ({
								...t,
								nextRunPrimary: t.nextRunAt ? formatTimestampInZone(t.nextRunAt, t.timezone) : null,
								nextRunSecondary: t.nextRunAt ? formatTimestampInZone(t.nextRunAt, t.secondaryTimezone) : null,
							}));
						} finally {
							hub.release();
						}
					},
				};
			}
			if (m === "GET" && segs.length === 2 && segs[1] === "runs") {
				return {
					scope: "automations:read",
					run: async (ctx, req) => {
						const limit = Math.min(100, Math.max(1, Number(req.query.get("limit") || 30) || 30));
						const automationId = req.query.get("automationId")?.trim();
						const hub = await ctx.get(AutomationsHub, {});
						try {
							return await hub.listRuns({ ...(automationId ? { automationId } : {}), limit }, ctx);
						} finally {
							hub.release();
						}
					},
				};
			}
			if (m === "POST" && segs.length === 1) {
				return {
					scope: "automations:write",
					run: async (ctx, req) => {
						const body = await readBodyObj(req);
						const hub = await ctx.get(AutomationsHub, {});
						try {
							return await hub.create(body as never, ctx);
						} finally {
							hub.release();
						}
					},
				};
			}
			if (segs.length >= 2) {
				const autoId = segs[1]!;
				if (m === "GET" && segs.length === 2) {
					return {
						scope: "automations:read",
						run: async (ctx) => {
							const hub = await ctx.get(AutomationsHub, {});
							try {
								const found = hub.tasks.value.find((t) => t.id === autoId);
								if (!found) throw new ApiHttpError(404, "not_found", `Automation "${autoId}" not found.`);
								const runs = await hub.listRuns({ automationId: autoId, limit: 20 }, ctx);
								return { automation: found, runs };
							} finally {
								hub.release();
							}
						},
					};
				}
				if (m === "PATCH" && segs.length === 2) {
					return {
						scope: "automations:write",
						run: async (ctx, req) => {
							const body = await readBodyObj(req);
							const hub = await ctx.get(AutomationsHub, {});
							try {
								return await hub.update({ ...body, id: autoId } as never, ctx);
							} finally {
								hub.release();
							}
						},
					};
				}
				if (m === "DELETE" && segs.length === 2) {
					return {
						scope: "automations:write",
						run: async (ctx) => {
							const hub = await ctx.get(AutomationsHub, {});
							try {
								await hub.remove({ id: autoId }, ctx);
								return { ok: true, id: autoId };
							} finally {
								hub.release();
							}
						},
					};
				}
				if (m === "POST" && segs.length === 3 && segs[2] === "toggle") {
					return {
						scope: "automations:write",
						run: async (ctx, req) => {
							const body = await readBodyObj(req).catch(() => ({}) as Record<string, unknown>);
							const hub = await ctx.get(AutomationsHub, {});
							try {
								const existing = hub.tasks.value.find((t) => t.id === autoId);
								if (!existing) throw new ApiHttpError(404, "not_found", `Automation "${autoId}" not found.`);
								const enabled = typeof body.enabled === "boolean" ? body.enabled : !existing.enabled;
								return await hub.update({ id: autoId, enabled }, ctx);
							} finally {
								hub.release();
							}
						},
					};
				}
				if (m === "POST" && segs.length === 3 && segs[2] === "run") {
					return {
						scope: "automations:run",
						run: async (ctx) => {
							const hub = await ctx.get(AutomationsHub, {});
							try {
								return await hub.runNow({ id: autoId, trigger: "manual" }, ctx);
							} finally {
								hub.release();
							}
						},
					};
				}
			}
		}

		// --- InstaBox Fleet (non-destructive: list, create, wake, pause; delete stays UI-only) ---
		if (segs[0] === "fleet" && segs[1] === "boxes") {
			if (m === "GET" && segs.length === 2) {
				return {
					scope: "fleet:read",
					run: async (ctx) => {
						const pi = await resolvePiRoot(ctx);
						const list = await ctx.get(ThingsList, { workspace: pi, kind: InstaboxMachineKind.name, from: "" });
						let rows: readonly { readonly thing: ThingId; readonly name: string }[] = [];
						try {
							const w = await list.list.watch(ctx);
							rows = w.value.rows;
							await w.stop();
						} finally {
							list.release();
						}
						return await Promise.all(
							rows.map(async (r) => {
								const box = await ctx.get(InstaboxMachineKind.contract, { workspace: pi, thing: r.thing });
								try {
									return {
										id: r.thing,
										name: r.name,
										status: box.status.value,
										cloudState: box.cloudState?.value ?? "unknown",
										template: box.template?.value ?? "",
										cloudMachineId: box.machineId?.value ?? "",
										boundSessionId: box.boundSessionId?.value ?? "",
										workspaceDir: box.workspaceDir?.value ?? "",
									};
								} finally {
									box.release();
								}
							}),
						);
					},
				};
			}
			if (m === "POST" && segs.length === 2) {
				return {
					scope: "fleet:manage",
					run: async (ctx, req) => {
						const body = await readBodyObj(req);
						const pi = await resolvePiRoot(ctx);
						const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : "instabox";
						const input: InstaboxMachineInput = {
							mode: "provision",
							...(typeof body.name === "string" && body.name.trim() ? { machineName: body.name.trim() } : {}),
							...(typeof body.snapshotId === "string" && body.snapshotId.trim()
								? { snapshotId: body.snapshotId.trim() }
								: {}),
							...(typeof body.template === "string" && body.template.trim()
								? { template: body.template.trim() }
								: {}),
							...(typeof body.vcpus === "number" ? { vcpus: body.vcpus } : {}),
							...(typeof body.memMiB === "number" ? { memMiB: body.memMiB } : {}),
							...(typeof body.workspaceDir === "string" && body.workspaceDir.trim()
								? { workspaceDir: body.workspaceDir.trim() }
								: {}),
							...(body.shared === true ? { boundSessionId: "*" } : {}),
						};
						const ws = await ctx.get(Workspace, { workspace: pi });
						let machineId: ThingId;
						try {
							if (!ws.makeThing) throw new ApiHttpError(403, "forbidden", "Cannot provision InstaBox VM.");
							const made = await ws.makeThing({ kind: InstaboxMachineKind.name, name, input }, ctx);
							machineId = made.thing;
						} finally {
							ws.release();
						}
						await reconnectMachine(machineId as MachineId, ctx).catch(() => {});
						return { id: machineId, name, folder: input.workspaceDir ?? "/data/workspace" };
					},
				};
			}
			if (m === "POST" && segs.length === 4 && (segs[3] === "wake" || segs[3] === "pause")) {
				const machineId = segs[2]! as ThingId;
				const action = segs[3]!;
				return {
					scope: "fleet:manage",
					run: async (ctx) => {
						const pi = await resolvePiRoot(ctx);
						const box = await ctx.get(InstaboxMachineKind.contract, { workspace: pi, thing: machineId });
						try {
							if (action === "wake") {
								if (!box.wake) throw new ApiHttpError(403, "forbidden", "Cannot wake VM.");
								await box.wake(ctx);
							} else {
								if (!box.pause) throw new ApiHttpError(403, "forbidden", "Cannot pause VM.");
								await box.pause(ctx);
							}
							return { ok: true, id: machineId, cloudState: box.cloudState?.value ?? "unknown" };
						} finally {
							box.release();
						}
					},
				};
			}
		}

		// --- Guardrails Presets ---
		if (m === "GET" && segs.length === 2 && segs[0] === "guardrails" && segs[1] === "presets") {
			return {
				scope: "guardrails:read",
				run: async (ctx) => {
					const hub = await ctx.get(GuardrailsHub, {});
					try {
						return hub.presets.value;
					} finally {
						hub.release();
					}
				},
			};
		}

		// --- Global Stats Summary ---
		if (m === "GET" && segs.length === 2 && segs[0] === "stats" && segs[1] === "summary") {
			return {
				scope: "stats:read",
				run: async (ctx, req) => {
					const range = req.query.get("range") || "7d";
					const hours = range === "24h" ? 24 : range === "30d" ? 720 : range === "90d" ? 2160 : 168;
					const since = epochOf(Date.now() - hours * 3_600_000);
					const history = await ctx.get(StatsHistory, {});
					try {
						return await history.report(
							{ since, bucket: range === "24h" ? "hour" : "day", offsetMinutes: 0 },
							ctx,
						);
					} finally {
						history.release();
					}
				},
			};
		}

		return null;
	};

	const handleHttp = async (req: HttpRequest, ctx: Context): Promise<HttpResponse> => {
		const startedAt = Date.now();
		const requestId = uuidv7();
		const subPath = `/${req.params["*"] ?? ""}`;
		const method = req.method.toUpperCase();
		const store = deps.getKeyStore();

		let keyId = "";
		let finalResponse: HttpResponse;

		try {
			// 1. Reject cross-site browser requests and query-string credentials.
			const fetchSite = req.headers.get("sec-fetch-site");
			if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
				finalResponse = errJson(
					403,
					"cross_site_forbidden",
					"Cross-site browser requests are not permitted.",
					requestId,
				);
				return finalResponse;
			}
			if (req.query.has("token") || req.query.has("api_key") || req.query.has("key")) {
				finalResponse = errJson(
					400,
					"query_credential_forbidden",
					"Pass credentials in Authorization: Bearer header only.",
					requestId,
				);
				return finalResponse;
			}

			// 2. Require explicit API Bearer token (never accept Pi sign-in cookie or session auth!).
			const authHeader = req.headers.get("authorization") ?? "";
			const bearerMatch = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
			if (!bearerMatch?.[1]) {
				finalResponse = errJson(401, "missing_token", "Missing Authorization: Bearer API key.", requestId);
				return finalResponse;
			}

			const verified = await store.verifyBearer({ token: bearerMatch[1] }, ctx);
			keyId = verified.id;
			if (!verified.ok) {
				finalResponse = errJson(401, verified.code, "Invalid, expired, or revoked API key.", requestId);
				return finalResponse;
			}

			// 3. Per-key sliding-window rate limit.
			const isMutation = method !== "GET" && method !== "HEAD";
			const rate = limiter.check(verified.id, isMutation);
			if (!rate.allowed) {
				finalResponse = errJson(429, "rate_limited", "Rate limit exceeded.", requestId, {
					"retry-after": String(rate.retryAfterSec),
				});
				return finalResponse;
			}

			// 4. Match route & verify required scope.
			const matched = matchRoute(method, subPath);
			if (!matched) {
				finalResponse = errJson(404, "not_found", `Unknown v1 endpoint: ${method} ${subPath}`, requestId);
				return finalResponse;
			}
			const scopeSet = new Set(verified.scopes);
			if (!scopeSet.has(matched.scope)) {
				finalResponse = errJson(403, "insufficient_scope", `Missing required scope "${matched.scope}".`, requestId);
				return finalResponse;
			}

			// 5. Execute strictly as the issuing owner person via ServerRuntime.host.root.
			const rt = deps.getRuntime();
			if (!rt) {
				finalResponse = errJson(503, "server_unavailable", "Server runtime unavailable.", requestId);
				return finalResponse;
			}
			const ownerPrincipal: PiRoamPrincipal = {
				kind: "person",
				person: verified.ownerPerson as PersonId,
				name: verified.ownerName || "Owner",
			};

			const data = await rt.host.root((ownerCtx) => matched.run(ownerCtx, req, scopeSet), ctx, {
				principal: ownerPrincipal,
			});
			finalResponse = okJson(data, requestId, method === "POST" ? 201 : 200);
			return finalResponse;
		} catch (err) {
			if (err instanceof ApiHttpError) {
				finalResponse = errJson(err.status, err.code, err.message, requestId);
				return finalResponse;
			}
			const msg = err instanceof Error ? err.message : "Request failed.";
			const status = /forbidden|permission|owner/i.test(msg) ? 403 : /not found|unknown/i.test(msg) ? 404 : 400;
			finalResponse = errJson(
				status,
				status === 403 ? "forbidden" : status === 404 ? "not_found" : "request_failed",
				msg,
				requestId,
			);
			return finalResponse;
		} finally {
			const status =
				finalResponse! && "status" in finalResponse! && typeof finalResponse!.status === "number"
					? finalResponse!.status
					: 500;
			void store
				.recordAudit(
					{
						requestId,
						keyId,
						method,
						path: subPath,
						status,
						durationMs: Math.max(0, Date.now() - startedAt),
					},
					BACKGROUND_CONTEXT,
				)
				.catch(() => {});
		}
	};

	const dispatchLocal = async (args: LocalBridgeRequest, ctx: Context): Promise<LocalBridgeResponse> => {
		const startedAt = Date.now();
		const requestId = uuidv7();
		const method = args.method.toUpperCase();
		const subPath = args.subPath.startsWith("/") ? args.subPath : `/${args.subPath}`;
		const store = deps.getKeyStore();
		let status = 500;

		const replyJson = (httpStatus: number, payload: unknown): LocalBridgeResponse => {
			status = httpStatus;
			return {
				status: httpStatus,
				contentType: "application/json; charset=utf-8",
				body: JSON.stringify(payload),
				requestId,
			};
		};

		try {
			const matched = matchRoute(method, subPath);
			if (!matched) {
				return replyJson(404, {
					ok: false,
					error: { code: "not_found", message: `Unknown v1 endpoint: ${method} ${subPath}` },
					requestId,
				});
			}

			const scopeSet = new Set(args.scopes.filter((sc) => SCOPE_SET.has(sc)));
			if (!scopeSet.has(matched.scope)) {
				return replyJson(403, {
					ok: false,
					error: { code: "insufficient_scope", message: `Missing required scope "${matched.scope}".` },
					requestId,
				});
			}

			const rt = deps.getRuntime();
			if (!rt) {
				return replyJson(503, {
					ok: false,
					error: { code: "server_unavailable", message: "Server runtime unavailable." },
					requestId,
				});
			}

			const searchParams = new URLSearchParams();
			for (const entry of args.query) searchParams.append(entry.k, entry.v);
			const rawBody = args.body;
			const syntheticReq = {
				method,
				path: `${deps.basePath}${subPath}`,
				params: { "*": subPath.replace(/^\/+/, "") },
				query: searchParams,
				headers: new Headers({ "content-type": "application/json" }),
				json: async (maxBytes = MAX_JSON_BODY_BYTES) => {
					if (!rawBody || !rawBody.trim()) return {};
					if (Buffer.byteLength(rawBody, "utf8") > maxBytes) {
						throw new ApiHttpError(413, "payload_too_large", "Request body too large.");
					}
					try {
						return JSON.parse(rawBody);
					} catch {
						throw new ApiHttpError(400, "invalid_body", "Malformed JSON request body.");
					}
				},
			} as unknown as HttpRequest;

			// Synthesized owner principal WITHOUT `signIn`: can execute all scoped v1 endpoints
			// while keeping `ApiKeyManager` (which requires a real browser `signIn`) 100% blocked.
			const ownerPrincipal: PiRoamPrincipal = {
				kind: "person",
				person: args.person,
				name: args.personName || "Owner",
			};

			const data = await rt.host.root((ownerCtx) => matched.run(ownerCtx, syntheticReq, scopeSet), ctx, {
				principal: ownerPrincipal,
			});
			return replyJson(method === "POST" ? 201 : 200, { ok: true, data, requestId });
		} catch (err) {
			if (err instanceof ApiHttpError) {
				return replyJson(err.status, {
					ok: false,
					error: { code: err.code, message: err.message },
					requestId,
				});
			}
			const msg = err instanceof Error ? err.message : "Request failed.";
			const codeStatus = /forbidden|permission|owner/i.test(msg) ? 403 : /not found|unknown/i.test(msg) ? 404 : 400;
			return replyJson(codeStatus, {
				ok: false,
				error: {
					code: codeStatus === 403 ? "forbidden" : codeStatus === 404 ? "not_found" : "request_failed",
					message: msg,
				},
				requestId,
			});
		} finally {
			void store
				.recordAudit(
					{
						requestId,
						keyId: "local-acp",
						method,
						path: subPath,
						status,
						durationMs: Math.max(0, Date.now() - startedAt),
					},
					BACKGROUND_CONTEXT,
				)
				.catch(() => {});
		}
	};

	return { handleHttp, dispatchLocal };
}

export function createV1HttpHandler(deps: {
	readonly getRuntime: () => ServerRuntime | undefined;
	readonly getKeyStore: () => Reference<typeof ApiKeyStore>;
	readonly basePath: string;
}): (req: HttpRequest, ctx: Context) => Promise<HttpResponse> {
	return createV1Router(deps).handleHttp;
}
