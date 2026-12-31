// Unified Bifrost Manager server snapshot builder:
// Combines configured Bifrost Gateway providers (remote or local URLs) with optional local host Bifrost
// diagnostics (127.0.0.1:8083 / 9092, bifrost-sync.service, and models.json drift checks) when present on the host.

import { execFile } from "node:child_process";
import { readFile, readlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { NO_TIME } from "@earendil-works/pi-roam/v1";
import { THINKING_LEVELS } from "@earendil-works/pi-roam/v1/harness";
import {
	type BifrostSnapshot,
	type BifrostUsageSnapshot,
	type BifrostUsageSourceEntry,
	type GatewaySummary,
	type GatewayUsagePayload,
	isLocalUrl,
	type Loaded,
	type LocalHostStatus,
	missing,
	type Row,
} from "./data.ts";
import { type BifrostDiscoveredModel, scrubBifrostError } from "./models.ts";

export type GatewaySnapshotInput = {
	readonly thing: string;
	readonly baseUrl: string;
	readonly status: string;
	readonly models: readonly BifrostDiscoveredModel[];
	readonly skippedCount: number;
	readonly refreshedAt: number;
	readonly lastCheckedAt: number;
	readonly lastError: string;
};

const home = homedir();
const localVkBin = join(home, ".local/bin/bifrost-vk");
const run = promisify(execFile);

const asObj = (v: unknown): Record<string, unknown> =>
	v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const asStrings = (v: unknown) =>
	Array.isArray(v) ? v.filter((s): s is string => typeof s === "string" && s.length <= 128).slice(0, 60) : [];
const asNum = (v: unknown, scale = 1): number | null => {
	const n = typeof v === "string" && v.trim() ? Number(v) : v;
	return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Number((n * scale).toFixed(8)) : null;
};

async function safe<T>(op: () => Promise<T>): Promise<T | null> {
	try {
		return await op();
	} catch {
		return null;
	}
}

async function fetchLocal(port: 8083 | 9092, path: string, vk?: string): Promise<unknown> {
	const res = await fetch(`http://127.0.0.1:${port}/${path}`, {
		redirect: "error",
		signal: AbortSignal.timeout(5000),
		headers: vk ? { "x-bf-vk": vk, Authorization: `Bearer ${vk}` } : {},
	});
	if (!res.ok) throw new Error("unavailable");
	return res.json();
}

const isLocalManagedUrl = (url: unknown) => url === "http://127.0.0.1:8083/v1" || url === "http://127.0.0.1:18983/v1";

export function parseLocalPiModels(raw: unknown): Map<string, Loaded> {
	const providers = asObj(asObj(raw).providers);
	const result = new Map<string, Loaded>();
	for (const [name, value] of Object.entries(providers)) {
		const p = asObj(value);
		if (
			(name !== "bifrost" && !name.startsWith("bifrost-")) ||
			!isLocalManagedUrl(p.baseUrl) ||
			!Array.isArray(p.models)
		) {
			continue;
		}
		for (const item of p.models) {
			const m = asObj(item);
			if (typeof m.id !== "string") continue;
			const c = asObj(m.cost);
			result.set(m.id, {
				name: typeof m.name === "string" ? m.name : null,
				context: asNum(m.contextWindow),
				output: asNum(m.maxTokens),
				vision: asStrings(m.input).includes("image"),
				reasoning: m.reasoning === true,
				efforts: Object.keys(asObj(m.thinkingLevelMap)).filter((k) => Boolean(asObj(m.thinkingLevelMap)[k])),
				cost: {
					input: asNum(c.input),
					output: asNum(c.output),
					read: asNum(c.cacheRead),
					write: asNum(c.cacheWrite),
				},
			});
		}
	}
	return result;
}

export function parseDiscoveryList(raw: unknown): Map<string, boolean> {
	const d = asObj(raw);
	if (
		!Array.isArray(d.data) ||
		!d.data.length ||
		d.has_more ||
		d.error ||
		d.errors ||
		d.next_page_token ||
		(d.total !== undefined && d.total !== d.data.length)
	) {
		throw new Error("invalid");
	}
	const result = new Map<string, boolean>();
	for (const item of d.data) {
		const m = asObj(item);
		if (typeof m.id !== "string" || result.has(m.id)) throw new Error("invalid");
		result.set(m.id, m.metadata_degraded === true);
	}
	return result;
}

export function mergeLocalRows(
	feed: Record<string, unknown> | null,
	direct: Map<string, boolean> | null,
	gateway: Map<string, boolean> | null,
	pi: Map<string, Loaded> | null,
	cli: Map<string, Loaded> | null,
	routes?: Map<string, Record<string, unknown>>,
	inferred: Record<string, unknown> = {},
): Row[] {
	const ids = new Set([
		...Object.keys(feed ?? {}),
		...(direct?.keys() ?? []),
		...(gateway?.keys() ?? []),
		...(pi?.keys() ?? []),
		...(cli?.keys() ?? []),
	]);
	return [...ids].sort().map((id) => {
		const m = asObj(feed?.[id]);
		const loaded = pi?.get(id) ?? null;
		const flags: string[] = [];
		const fallback = inferred[id];
		const mode =
			fallback === "chat" || fallback === "decision" ? fallback : typeof m.mode === "string" ? m.mode : "unknown";
		const slash = id.indexOf("/");
		const row: Row = {
			id,
			name: loaded?.name ?? id.slice(slash + 1),
			provider: slash < 0 ? "Other" : id.slice(0, slash),
			mode,
			source: "local",
			gatewayUrl: "http://127.0.0.1:8083/v1",
			context: asNum(m.max_input_tokens ?? m.context_length),
			output: asNum(m.max_output_tokens),
			reasoning: m.supports_reasoning === true,
			tools: m.supports_function_calling === true,
			vision: m.supports_vision === true,
			efforts: asStrings(m.reasoning_effort_levels),
			inputs: asStrings(m.supported_modalities),
			outputs: asStrings(m.supported_output_modalities),
			cost: {
				input: asNum(m.input_cost_per_token, 1e6),
				output: asNum(m.output_cost_per_token, 1e6),
				read: asNum(m.cache_read_input_token_cost, 1e6),
				write: asNum(m.cache_creation_input_token_cost, 1e6),
			},
			degraded: gateway?.get(id) ?? null,
			visible: direct?.has(id) ?? null,
			pi: loaded,
			cli: cli?.has(id) ?? null,
			issues: flags,
		};
		if (fallback === "chat") flags.push("Chat inferred by sync");
		if (feed && !Object.hasOwn(feed, id)) flags.push("Drift: absent from feed");
		if (feed && mode === "unknown") flags.push("Unknown mode");
		if (feed && missing(row)) flags.push("Missing price");
		if (row.degraded) flags.push("Degraded");
		if (direct && gateway && direct.has(id) !== gateway.has(id)) flags.push("Drift: gateway visibility");
		if (pi && cli && JSON.stringify(loaded) !== JSON.stringify(cli.get(id) ?? null)) flags.push("Drift: Pi vs CLI");
		if (feed && pi && direct && Boolean(loaded) !== (row.visible && mode === "chat"))
			flags.push("Drift: Pi selection");
		if (feed && loaded) {
			const route = routes?.get(id);
			const expectedOutput = asNum(route?.max_output_tokens);
			const expectedContext = asNum(route?.context_length ?? route?.max_input_tokens);
			const efforts = asStrings(asObj(route?.reasoning).supported_efforts);
			const normalized = (a: readonly string[]) =>
				[...new Set(a.filter((l) => l !== "none" && l !== "off"))].sort().join(",");
			if (
				loaded.output !== (expectedOutput ?? (route ? 32000 : row.output)) ||
				loaded.context !== (expectedContext ?? (route ? 256000 : row.context))
			) {
				flags.push("Drift: limits");
			}
			if (
				(expectedOutput !== null && expectedOutput !== row.output) ||
				(expectedContext !== null && expectedContext !== row.context)
			) {
				flags.push("Catalog differs from route: limits");
			}
			if (loaded.reasoning) {
				if (!loaded.efforts.length) flags.push("No explicit efforts · Pi defaults");
				const defaults =
					route && !efforts.length && route.supports_reasoning !== false && route.reasoning !== false;
				if (defaults) flags.push("Fallback efforts · Off uses provider default");
				if (
					normalized(loaded.efforts) !==
					normalized(defaults ? ["low", "medium", "high", "xhigh", "max"] : route ? efforts : row.efforts)
				) {
					flags.push("Drift: reasoning efforts");
				}
				if (route && normalized(efforts) !== normalized(row.efforts)) {
					flags.push("Catalog differs from route: efforts");
				}
			}
			const unknownReasoning =
				route && route.supports_reasoning == null && typeof route.reasoning !== "boolean" && !efforts.length;
			if (loaded.reasoning !== (unknownReasoning ? true : row.reasoning) || loaded.vision !== row.vision) {
				flags.push("Drift: flags");
			}
			if (
				(["input", "output", "read", "write"] as const).some(
					(k) =>
						row.cost[k] !== null &&
						(loaded.cost[k] === null || Math.abs(loaded.cost[k] - row.cost[k]) > 0.000050001),
				)
			) {
				flags.push("Drift: prices");
			}
		}
		return row;
	});
}

export function markSyncIssues(rows: Row[], raw: unknown): LocalHostStatus["quality"] {
	const report = asObj(raw);
	const issues = asObj(report.issues);
	const total = asNum(report.total);
	const checkedAt = asNum(report.checkedAt);
	const count = Object.keys(issues).length;
	if (!total || !checkedAt || !Number.isSafeInteger(total) || count > total || typeof report.blocked !== "boolean") {
		return undefined;
	}
	for (const row of rows) {
		const reason = issues[row.id];
		if (reason === "unclassified" || reason === "invalid metadata") {
			row.issues.unshift(`Sync: ${reason}`);
		}
	}
	return { count, total, checkedAt, blocked: report.blocked };
}

export function gatewayModelToRow(model: BifrostDiscoveredModel, gateway: GatewaySnapshotInput): Row {
	const slash = model.id.indexOf("/");
	const provider = slash < 0 ? "Bifrost" : model.id.slice(0, slash);
	const displayName = slash < 0 ? model.name : model.name.slice(slash + 1);
	const vision = model.input.includes("image");
	const loaded: Loaded = {
		name: model.name,
		context: model.contextWindow,
		output: model.maxTokens,
		vision,
		reasoning: model.reasoning,
		efforts: [...model.efforts],
		cost: {
			input: model.cost.input,
			output: model.cost.output,
			read: model.cost.cacheRead,
			write: model.cost.cacheWrite,
		},
	};
	const issues: string[] = [];
	if (gateway.status !== "signedIn") issues.push("Gateway sign-in required");
	if (gateway.lastError) issues.push("Gateway refresh error");
	return {
		id: model.id,
		provider,
		name: displayName,
		mode: "chat",
		source: "gateway",
		gatewayUrl: gateway.baseUrl,
		context: model.contextWindow,
		output: model.maxTokens,
		cost: loaded.cost,
		reasoning: model.reasoning,
		vision,
		tools: true,
		efforts: [...model.efforts],
		inputs: [...model.input],
		outputs: ["text"],
		degraded: false,
		visible: gateway.status === "signedIn",
		pi: gateway.status === "signedIn" ? loaded : null,
		cli: null,
		issues,
	};
}

export function mergeGatewayAndLocalRows(localRows: Row[], gateways: readonly GatewaySnapshotInput[]): Row[] {
	const byId = new Map<string, Row>();
	for (const row of localRows) byId.set(row.id, row);

	for (const gw of gateways) {
		for (const model of gw.models) {
			const gwRow = gatewayModelToRow(model, gw);
			const existing = byId.get(model.id);
			if (!existing) {
				byId.set(model.id, gwRow);
			} else {
				byId.set(model.id, {
					...existing,
					source: "both",
					gatewayUrl: gw.baseUrl,
					pi: existing.pi ?? gwRow.pi,
				});
			}
		}
	}
	return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

async function runCommand(path: string, args: string[]): Promise<string> {
	return (await run(path, args, { timeout: 4500, maxBuffer: 64000, encoding: "utf8" })).stdout.trim();
}

async function readLocalSyncHistory(): Promise<string[]> {
	const lines = await runCommand("/usr/bin/journalctl", [
		"--user",
		"-u",
		"bifrost-sync.service",
		"-n",
		"75",
		"-o",
		"short-iso",
		"--no-pager",
	]);
	return lines
		.split("\n")
		.flatMap((line) => {
			const m = line.match(
				/^(\S+) .*server\/default\/models\.json: chat=(\d+) added=(\d+) removed=(\d+) .*changed=(True|False)/,
			);
			return m
				? [`${m[1]} · ${m[2]} chat · +${m[3]} / −${m[4]} · ${m[5] === "True" ? "updated" : "unchanged"}`]
				: [];
		})
		.slice(-6)
		.reverse();
}

export async function buildUnifiedSnapshot(
	gateways: readonly GatewaySnapshotInput[],
	options?: { readonly probeLocal?: boolean },
): Promise<BifrostSnapshot> {
	const probeLocal = options?.probeLocal !== false;
	const gatewaySummaries: GatewaySummary[] = gateways.map((g) => ({
		thing: g.thing,
		baseUrl: g.baseUrl,
		isLocal: isLocalUrl(g.baseUrl),
		status: g.status,
		modelCount: g.models.length,
		skippedCount: g.skippedCount,
		refreshedAt: g.refreshedAt === NO_TIME ? null : g.refreshedAt,
		lastCheckedAt: g.lastCheckedAt === NO_TIME ? null : g.lastCheckedAt,
		lastError: g.lastError || null,
	}));

	let localStatus: LocalHostStatus | null = null;
	let localRows: Row[] = [];
	const warnings: string[] = [];

	if (probeLocal) {
		const vk = await safe(() => runCommand(localVkBin, []));
		const readPiFile = (rel: string) =>
			safe(async () => parseLocalPiModels(JSON.parse(await readFile(join(home, rel), "utf8"))));
		const routes = new Map<string, Record<string, unknown>>();
		const discovery = (port: 8083 | 9092) =>
			safe(async () => {
				if (!vk) throw new Error("unauthorized");
				const raw = await fetchLocal(port, "v1/models", vk);
				const result = parseDiscoveryList(raw);
				if (port === 9092) {
					for (const item of asObj(raw).data as unknown[]) {
						const row = asObj(item);
						routes.set(String(row.id), row);
					}
				}
				return result;
			});
		const sys = (unit: string, field: string) =>
			safe(() => runCommand("/usr/bin/systemctl", ["--user", "show", unit, `--property=${field}`, "--value"]));

		const [api, gateway, ver, feed, direct, enriched, pi, cli, sync, timer, last, hist, release] = await Promise.all([
			safe(() => fetchLocal(8083, "health")),
			safe(() => fetchLocal(9092, "health")),
			safe(() => fetchLocal(8083, "api/version")),
			safe(async () => {
				const f = asObj(await fetchLocal(9092, "v1/bifrost-params"));
				if (!Object.keys(f).length || !Object.keys(f).every((k) => k.includes("/")))
					throw new Error("invalid feed");
				return f;
			}),
			discovery(8083),
			discovery(9092),
			readPiFile(".config/pi/server/default/models.json"),
			readPiFile(".pi/agent/models.json"),
			sys("bifrost-sync.service", "Result"),
			sys("bifrost-sync.timer", "ActiveState"),
			sys("bifrost-sync.service", "InactiveEnterTimestamp"),
			safe(readLocalSyncHistory),
			safe(() => readlink("/opt/laggingway-ops/current")),
		]);

		const hasLocalHostStack = Boolean(
			api ||
				gateway ||
				feed ||
				direct ||
				enriched ||
				(pi && pi.size > 0) ||
				(cli && cli.size > 0) ||
				(timer && timer !== "inactive" && timer !== ""),
		);

		if (hasLocalHostStack) {
			const state = asObj(
				await safe(async () =>
					JSON.parse(await readFile(join(home, ".local/state/bifrost-sync/status.json"), "utf8")),
				),
			);
			const verifiedAt = asNum(state.verifiedAt);
			const report = await safe(async () =>
				JSON.parse(await readFile(join(home, ".local/state/bifrost-sync/quality.json"), "utf8")),
			);
			localRows = mergeLocalRows(
				feed,
				direct,
				enriched,
				pi,
				cli,
				enriched ? routes : undefined,
				asObj(asObj(report).inferred),
			);
			const quality = markSyncIssues(localRows, report);

			if (state.namesFresh === false)
				warnings.push("Public name refresh unavailable. Using cached or local labels.");
			if (!verifiedAt || Date.now() - verifiedAt * 1000 > 360_000) {
				warnings.push("No verified local reconciliation in the last six minutes. Showing available metadata.");
			}
			if (timer !== "active" || sync !== "success") {
				warnings.push("Check the local sync timer and last service result in Maintenance.");
			}
			if (!feed) warnings.push("Local parameter feed (9092) unavailable. Catalog values are unverified.");
			if (!direct || !enriched)
				warnings.push("Local authenticated discovery incomplete. Some checks are unavailable.");
			if (!pi || !cli) warnings.push("One or both local Pi models.json files could not be read.");

			localStatus = {
				api: asObj(api).status === "ok",
				gateway: asObj(gateway).status === "ok" && asObj(gateway).catalog === true,
				version: typeof ver === "string" && /^v?[\d.]+$/.test(ver) ? ver : "Unavailable",
				release: release?.match(/[0-9a-f]{40}$/)?.[0]?.slice(0, 10) ?? "Unavailable",
				models: feed ? Object.keys(feed).length : null,
				directCount: direct?.size ?? null,
				gatewayCount: enriched?.size ?? null,
				sync: sync || "Unknown",
				timer: timer ? timer === "active" : null,
				lastSync: last || "Unavailable",
				history: hist ?? [],
				publicNames: asNum(state.publicNames),
				verifiedAt,
				backup: state.backup === true,
				...(quality ? { quality } : {}),
			};
		}
	}

	for (const gw of gatewaySummaries) {
		if (gw.status !== "signedIn") {
			warnings.push(`Gateway ${gw.baseUrl} requires a valid API key / Virtual Key.`);
		} else if (gw.lastError) {
			warnings.push(`Gateway ${gw.baseUrl} last refresh failed: ${gw.lastError}`);
		}
	}

	const rows = mergeGatewayAndLocalRows(localRows, gateways);
	const hasGateways = gatewaySummaries.length > 0;
	const hasLocal = localStatus !== null;
	const mode: BifrostSnapshot["mode"] =
		hasLocal && hasGateways
			? "hybrid"
			: hasLocal
				? "local"
				: hasGateways
					? gatewaySummaries.every((g) => g.isLocal)
						? "local"
						: "remote"
					: "unconfigured";

	return {
		time: Date.now(),
		mode,
		gateways: gatewaySummaries,
		local: localStatus,
		warnings,
		rows,
	};
}

/** Emits reasoning effort level names from local `models.json` `bifrost-*` entries (never secrets or connection settings). */
export function localCapabilityRows(raw: unknown): { providerName: string; model: string; levels: string[] }[] {
	const rows: { providerName: string; model: string; levels: string[] }[] = [];
	for (const [providerName, value] of Object.entries(asObj(asObj(raw).providers))) {
		const p = asObj(value);
		if (
			!(providerName === "bifrost" || providerName.startsWith("bifrost-")) ||
			!isLocalManagedUrl(p.baseUrl) ||
			!Array.isArray(p.models)
		) {
			continue;
		}
		for (const item of p.models) {
			const m = asObj(item);
			const map = asObj(m.thinkingLevelMap);
			if (typeof m.id !== "string" || m.reasoning !== true) continue;
			const levels = THINKING_LEVELS.filter((level) =>
				Object.hasOwn(map, level) ? typeof map[level] === "string" : level !== "xhigh" && level !== "max",
			);
			if (levels.length) rows.push({ providerName, model: m.id, levels });
		}
	}
	return rows;
}

export async function readLocalCapabilities(): Promise<string> {
	const raw = await safe(async () =>
		JSON.parse(await readFile(join(home, ".config/pi/server/default/models.json"), "utf8")),
	);
	return JSON.stringify(raw ? localCapabilityRows(raw) : []);
}

export async function triggerLocalCatalogRefresh(): Promise<boolean> {
	const vk = await safe(() => runCommand(localVkBin, []));
	if (!vk) return false;
	try {
		const res = await fetch("http://127.0.0.1:9092/v1/refresh", {
			method: "POST",
			redirect: "error",
			signal: AbortSignal.timeout(125_000),
			headers: { "x-bf-vk": vk, Authorization: `Bearer ${vk}` },
		});
		return res.ok;
	} catch {
		return false;
	}
}

export async function reconcileLocalSync(): Promise<boolean> {
	// Best-effort zero-LLM upstream catalog enrichment on 9092 when supported by the local host.
	await triggerLocalCatalogRefresh().catch(() => false);
	try {
		await run("/usr/bin/systemctl", ["--user", "start", "bifrost-sync.service"], { timeout: 60000, maxBuffer: 4096 });
		return true;
	} catch {
		return false;
	}
}

export function usageEndpointOf(baseUrl: string): string {
	const u = new URL(baseUrl);
	return `${u.origin}/v1/usage`;
}

export function parseUsagePayload(raw: unknown): GatewayUsagePayload | null {
	const obj = asObj(raw);
	if (!Array.isArray(obj.providers)) return null;
	return {
		ok: obj.ok !== false,
		version: typeof obj.version === "number" ? obj.version : 1,
		checkedAt: typeof obj.checkedAt === "string" ? obj.checkedAt : new Date().toISOString(),
		stale: obj.stale === true,
		virtualKey:
			obj.virtualKey && typeof obj.virtualKey === "object"
				? (obj.virtualKey as GatewayUsagePayload["virtualKey"])
				: undefined,
		gatewayTotals:
			obj.gatewayTotals && typeof obj.gatewayTotals === "object"
				? (obj.gatewayTotals as GatewayUsagePayload["gatewayTotals"])
				: undefined,
		providers: obj.providers as GatewayUsagePayload["providers"],
	};
}

export async function fetchUsageUrl(
	id: string,
	label: string,
	url: string,
	vk: string,
): Promise<BifrostUsageSourceEntry> {
	try {
		const res = await fetch(url, {
			method: "GET",
			redirect: "error",
			signal: AbortSignal.timeout(10_000),
			headers: {
				"x-bf-vk": vk,
				Authorization: `Bearer ${vk}`,
				Accept: "application/json",
			},
		});
		if (!res.ok) {
			return { id, label, baseUrl: url, data: null, error: `Usage endpoint returned HTTP ${res.status}` };
		}
		const parsed = parseUsagePayload(await res.json());
		if (!parsed) {
			return { id, label, baseUrl: url, data: null, error: "Invalid usage payload" };
		}
		return { id, label, baseUrl: url, data: parsed, error: null };
	} catch (err) {
		const msg = err instanceof Error ? err.message : "Usage fetch failed";
		return { id, label, baseUrl: url, data: null, error: scrubBifrostError(msg) };
	}
}

export async function buildUsageSnapshot(
	remoteTargets: readonly {
		readonly id: string;
		readonly label: string;
		readonly baseUrl: string;
		readonly vk: string;
	}[],
	options?: { readonly probeLocal?: boolean },
): Promise<BifrostUsageSnapshot> {
	const tasks: Promise<BifrostUsageSourceEntry | null>[] = [];
	if (options?.probeLocal !== false) {
		tasks.push(
			(async () => {
				const vk = await safe(() => runCommand(localVkBin, []));
				if (!vk) return null;
				const health = await safe(() => fetchLocal(9092, "health"));
				if (!health) return null;
				return await fetchUsageUrl("local:9092", "Local Bifrost (9092)", "http://127.0.0.1:9092/v1/usage", vk);
			})(),
		);
	}
	for (const target of remoteTargets) {
		let url: string;
		try {
			url = usageEndpointOf(target.baseUrl);
		} catch {
			continue;
		}
		tasks.push(fetchUsageUrl(target.id, target.label, url, target.vk));
	}
	const settled = (await Promise.all(tasks)).filter((x): x is BifrostUsageSourceEntry => x !== null);
	return { time: Date.now(), sources: settled };
}
