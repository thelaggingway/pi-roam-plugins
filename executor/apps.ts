// Discovery-only server-side Executor app inventory and app inspection helpers.
// Pure parsing/filtering: callers provide a CLI runner; no raw app source, config, account or credential
// fields ever leave these functions. Only fixed read-only discovery commands are issued, with bounded pagination
// for tool listing and no retries or approvals.

import type { ContextItem } from "../context-hub/contract.web.ts";
import type { ExecutorApp, ExecutorAppInspection, ExecutorCliResult } from "./contract.ts";

export const APP_LIST_PATH = "tools.executor.appManagement.list";
export const APP_INVENTORY_TTL_MS = 10 * 60 * 1000;
export const APP_INVENTORY_MAX_AGE_MS = APP_INVENTORY_TTL_MS;
export const APP_INSPECTION_SKILLS_TIMEOUT_MS = 4 * 60 * 1000;
export const APPS_MAX = 200;
export const INSPECT_TOOLS_MAX = 100;
export const INSPECT_SKILLS_MAX = 100;
export const INSPECT_PAGES_MAX = 4;
export const INSPECT_OFFSET_MAX = 500;

export type AppRunRequest = {
	subcommand: "call" | "search" | "skills";
	args: string[];
	stdin?: string;
};
export type AppRun = (request: AppRunRequest) => Promise<ExecutorCliResult>;

type Row = Record<string, unknown>;

export type AppDiscovery = {
	readonly ok: boolean;
	readonly apps: ExecutorApp[];
	readonly notice: string;
	readonly ambiguous: number;
	readonly truncated: boolean;
};

const CREDENTIAL_RE =
	/(?:bearer\s+|(?:password|secret|api[_ -]?key|token)\s*[:=]|(?:sk-|ghp_|ntn_|secret_|xox[baprs]-)[\w-]{10,}|-----BEGIN .*PRIVATE KEY)/i;
const SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const TOOL_SEGMENT = String.raw`[\w$-]+`;
const BRACKET_SEGMENT = String.raw`\["[\w.$:-]+"\]`;

class PendingError extends Error {}
class DiscoveryError extends Error {}

function row(value: unknown): Row {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new DiscoveryError("Expected object");
	return value as Row;
}

function optionalRow(value: unknown): Row | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
	return value as Row;
}

/** Sanitized, single-line text suitable for UI/reference metadata; "" for non-strings or credential-like text. */
export function safeMetadataText(value: unknown, max: number): string {
	if (typeof value !== "string") return "";
	if (CREDENTIAL_RE.test(value)) return "";
	// Strip control characters and collapse whitespace; bound by code units.
	let normalized = "";
	for (const char of value) {
		const code = char.charCodeAt(0);
		normalized += code < 32 || code === 127 ? " " : char;
	}
	return normalized.replace(/\s+/g, " ").trim().slice(0, max);
}

/** Safe app slug; "" for invalid values (including anything that cannot be a CLI namespace token). */
export function safeSlug(value: unknown): string {
	if (typeof value !== "string" || !SLUG_RE.test(value)) return "";
	if (CREDENTIAL_RE.test(value)) return "";
	return value;
}

/** Whether an inventory timestamp is still fresh for the given clock. */
export function inventoryFresh(expiresAt: number, now: number): boolean {
	return Number.isSafeInteger(expiresAt) && expiresAt > now;
}

export type AppsCacheEntry = {
	readonly key: string;
	readonly apps: readonly ExecutorApp[];
	readonly loadedAt: number;
	readonly expiresAt: number;
};

export const APPS_CACHE_ENTRIES_MAX = 8;

/** Opaque in-memory cache key isolating by owner, Executor host, and CLI profile. */
export function appsCacheKey(ownerKey: string, host: string, profile: string): string {
	return JSON.stringify([ownerKey, host.trim() || "https://api.executor.sh", profile.trim()]);
}

/** Returns only the fresh cached inventory for one owner/profile key; expired or foreign entries are ignored. */
export function cachedAppsFor(
	entries: readonly AppsCacheEntry[],
	key: string,
	now: number,
): { readonly apps: readonly ExecutorApp[]; readonly loadedAt: number; readonly expiresAt: number } {
	const entry = entries.find((candidate) => candidate.key === key && inventoryFresh(candidate.expiresAt, now));
	if (!entry) return { apps: [], loadedAt: 0, expiresAt: 0 };
	return { apps: entry.apps, loadedAt: entry.loadedAt, expiresAt: entry.expiresAt };
}

/** Prunes expired entries and bounds the number retained (newest first). */
export function pruneAppsCache(
	entries: readonly AppsCacheEntry[],
	now: number,
	maxEntries = APPS_CACHE_ENTRIES_MAX,
): AppsCacheEntry[] {
	const live = entries.filter((entry) => inventoryFresh(entry.expiresAt, now));
	live.sort((a, b) => b.loadedAt - a.loadedAt);
	return live.slice(0, Math.max(1, maxEntries));
}

/** Replaces one key's entry, dropping expired entries and other keys past the cap. */
export function upsertAppsCache(
	entries: readonly AppsCacheEntry[],
	entry: AppsCacheEntry,
	now: number,
	maxEntries = APPS_CACHE_ENTRIES_MAX,
): AppsCacheEntry[] {
	const others = entries.filter((candidate) => candidate.key !== entry.key);
	return pruneAppsCache([entry, ...others], now, maxEntries);
}

/** Removes one key's cached inventory. */
export function removeAppsCache(entries: readonly AppsCacheEntry[], key: string): AppsCacheEntry[] {
	return entries.filter((entry) => entry.key !== key);
}

/** Whether the fresh inventory for key contains the exact app slug. */
export function hasCachedApp(entries: readonly AppsCacheEntry[], key: string, slug: string, now: number): boolean {
	const cached = cachedAppsFor(entries, key, now);
	return cached.apps.some((app) => app.slug === slug);
}

function pending(value: unknown, depth = 0): boolean {
	if (!value || typeof value !== "object" || depth > 6) return false;
	const obj = value as Row;
	if (
		obj.requestId ||
		obj.approvalUrl ||
		obj.approval_url ||
		obj.request_id ||
		obj.pendingApproval ||
		/pending|paused|approval|waiting/i.test(String(obj.status ?? obj.kind))
	)
		return true;
	return [obj.execution, obj.value, obj.error, obj.approval, obj.result].some((part) => pending(part, depth + 1));
}

/** Decodes CLI JSON output, rejecting pending approvals and failed exit statuses without exposing raw output. */
function decode(result: ExecutorCliResult): Row {
	if (result.exitCode !== 0) throw new DiscoveryError("CLI exited non-zero");
	let response: Row | undefined;
	for (const output of [result.stderr, result.stdout]) {
		if (!output) continue;
		let parsed: Row;
		try {
			parsed = row(JSON.parse(output));
		} catch {
			if (/approval[_ -]?url|request[_ -]?id|pending[_ -]?approval|approval[_ -]?required|paused/i.test(output))
				throw new PendingError();
			continue;
		}
		if (pending(parsed)) throw new PendingError();
		if (output === result.stdout) response = parsed;
	}
	if (!response || response.error || response.ok === false) throw new DiscoveryError("Invalid CLI response");
	return response;
}

/** Parses a completed `tools.executor.appManagement.list` call and extracts only safe reference metadata. */
export function parseAppListResponse(result: ExecutorCliResult): {
	readonly apps: ExecutorApp[];
	readonly ambiguous: number;
	readonly truncated: boolean;
} {
	const response = decode(result);
	if (response.status !== "completed") throw new DiscoveryError("Listing not completed");
	const execution = row(response.execution);
	if (execution.ok !== true) throw new DiscoveryError("Listing failed");
	const tool = row(execution.value);
	if (tool.ok !== true || tool.path !== APP_LIST_PATH) throw new DiscoveryError("Unexpected listing tool");
	if (!Array.isArray(tool.value)) throw new DiscoveryError("Expected app list");
	const raw = tool.value as unknown[];
	const chosen = new Map<string, ExecutorApp>();
	const conflicted = new Set<string>();
	let truncated = false;
	for (const entry of raw.slice(0, 1000)) {
		const item = optionalRow(entry);
		if (!item) continue;
		const slug = safeSlug(item.slug);
		if (!slug) continue;
		const name = safeMetadataText(item.name, 120) || slug;
		const version = safeMetadataText(item.activeVersion, 64);
		const next: ExecutorApp = { slug, name, version };
		const previous = chosen.get(slug);
		if (previous) {
			if (previous.name !== next.name || previous.version !== next.version) {
				conflicted.add(slug);
				chosen.delete(slug);
			}
			continue;
		}
		if (conflicted.has(slug)) continue;
		chosen.set(slug, next);
	}
	const sorted = [...chosen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
	if (sorted.length > APPS_MAX) {
		truncated = true;
		return { apps: sorted.slice(0, APPS_MAX), ambiguous: conflicted.size, truncated };
	}
	return { apps: sorted, ambiguous: conflicted.size, truncated };
}

/** Deliberately lists the owner's authorized Executor apps via the fixed read-only management tool. */
export async function discoverApps(run: AppRun): Promise<AppDiscovery> {
	try {
		const result = await run({
			subcommand: "call",
			args: [APP_LIST_PATH, "--input-file", "-"],
			stdin: "{}",
		});
		const parsed = parseAppListResponse(result);
		const notes: string[] = [];
		if (parsed.ambiguous > 0) notes.push("Ambiguous app entries were skipped.");
		if (parsed.truncated) notes.push("App inventory truncated.");
		return {
			ok: true,
			apps: parsed.apps,
			notice: notes.join(" "),
			ambiguous: parsed.ambiguous,
			truncated: parsed.truncated,
		};
	} catch (error) {
		const paused = error instanceof PendingError;
		return {
			ok: false,
			apps: [],
			notice: paused
				? "Approval pending in Executor. Continue there; do not repeat this listing."
				: "Executor app inventory unavailable. Check your sign-in and CLI status.",
			ambiguous: 0,
			truncated: false,
		};
	}
}

function toolPathInNamespace(value: unknown, slug: string): string {
	if (typeof value !== "string" || value.length > 300 || CREDENTIAL_RE.test(value)) return "";
	const plain = `tools.${slug}.`;
	const bracketed = `tools["${slug}"].`;
	const rest = value.startsWith(plain)
		? value.slice(plain.length)
		: value.startsWith(bracketed)
			? value.slice(bracketed.length)
			: "";
	if (!rest) return "";
	const segmentPattern = new RegExp(`^${TOOL_SEGMENT}(?:(?:\\.${TOOL_SEGMENT})|(?:${BRACKET_SEGMENT}))*$`);
	return segmentPattern.test(rest) ? value : "";
}

function nextOffset(page: Row, previous: number): number | undefined {
	const next = optionalRow(page.next);
	const offset = next?.offset;
	if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset <= previous || offset > INSPECT_OFFSET_MAX)
		return undefined;
	return offset;
}

async function discoverTools(slug: string, run: AppRun): Promise<string[]> {
	const found = new Set<string>();
	let offset = 0;
	let page = decode(await run({ subcommand: "search", args: ["--namespace", slug, "--limit", "100"] }));
	// Consume every fetched page, with at most INSPECT_PAGES_MAX pages/searches total (page 4 is consumed,
	// never requested and dropped).
	for (let index = 0; index < INSPECT_PAGES_MAX; index++) {
		const items = Array.isArray(page.items) ? page.items.slice(0, 200) : [];
		for (const entry of items) {
			const item = optionalRow(entry);
			const path = toolPathInNamespace(item?.path, slug);
			if (path) found.add(path);
			if (found.size >= INSPECT_TOOLS_MAX) break;
		}
		if (found.size >= INSPECT_TOOLS_MAX) break;
		const next = nextOffset(page, offset);
		if (next === undefined) break;
		offset = next;
		// The last allowed page is already in hand; do not request another page we would not inspect.
		if (index === INSPECT_PAGES_MAX - 1) break;
		page = decode(
			await run({
				subcommand: "search",
				args: ["--namespace", slug, "--limit", "100", "--offset", String(offset)],
			}),
		);
	}
	return [...found].sort().slice(0, INSPECT_TOOLS_MAX);
}

async function discoverSkills(slug: string, run: AppRun): Promise<string[]> {
	const response = decode(await run({ subcommand: "skills", args: [] }));
	if (!Array.isArray(response.skills)) throw new DiscoveryError("Expected skills list");
	const found = new Set<string>();
	for (const entry of (response.skills as unknown[]).slice(0, 500)) {
		const item = optionalRow(entry);
		if (!item) continue;
		const app = optionalRow(item.app);
		if (app?.slug !== slug) continue;
		const name = safeMetadataText(item.name, 100);
		if (!/^[\w.$:-]{1,100}$/.test(name)) continue;
		found.add(name);
		if (found.size >= INSPECT_SKILLS_MAX) break;
	}
	return [...found].sort().slice(0, INSPECT_SKILLS_MAX);
}

/** On-demand, discovery-only inspection for one cached app slug: tool paths and skill names only. */
export async function inspectApp(
	slugInput: string,
	run: AppRun,
	options: { readonly includeSkills?: boolean } = {},
): Promise<ExecutorAppInspection> {
	const includeSkills = options.includeSkills !== false;
	const slug = safeSlug(slugInput);
	if (!slug) return { slug: "", tools: [], skills: [], notice: "App unavailable." };
	let tools: string[] = [];
	let skills: string[] = [];
	let failedTools = false;
	let failedSkills = false;
	try {
		tools = await discoverTools(slug, run);
	} catch (error) {
		failedTools = true;
		if (error instanceof PendingError) {
			return {
				slug,
				tools: [],
				skills: [],
				notice: "Approval pending in Executor. Continue there; do not repeat app inspection.",
			};
		}
	}
	if (includeSkills) {
		try {
			skills = await discoverSkills(slug, run);
		} catch (error) {
			failedSkills = true;
			if (error instanceof PendingError) {
				return {
					slug,
					tools: failedTools ? [] : tools,
					skills: [],
					notice: "Approval pending in Executor. Continue there; do not repeat app inspection.",
				};
			}
		}
	}
	const notice =
		failedTools && failedSkills
			? "App inspection unavailable. Check your sign-in and app access."
			: failedTools
				? "Tool discovery unavailable for this app."
				: failedSkills
					? "Skill discovery unavailable for this app."
					: "";
	return { slug, tools, skills, notice };
}

/** Single-line draft reference for an app: exactly `@executor:<slug>` (metadata stays preview-only). */
export function appReferenceText(app: Pick<ExecutorApp, "slug">): string {
	return `@executor:${app.slug}`;
}

/** Local-only browse filtering over cached apps (case-insensitive name/slug/version match). */
export function filterApps(apps: readonly ExecutorApp[], query: string): ExecutorApp[] {
	const needle = query.trim().toLowerCase();
	if (!needle) return apps.slice(0, 80);
	return apps
		.filter((app) => [app.name, app.slug, app.version].some((field) => field.toLowerCase().includes(needle)))
		.slice(0, 80);
}

/** Builds context items for cached apps; optional inspection previews stay preview-only. */
export function appItems(
	apps: readonly ExecutorApp[],
	query: string,
	inspections: ReadonlyMap<string, ExecutorAppInspection> = new Map(),
): ContextItem[] {
	return filterApps(apps, query).map((app) => {
		const inspection = inspections.get(app.slug);
		const lines = [`Slug: ${app.slug}`];
		if (app.version) lines.push(`Version: ${app.version}`);
		if (inspection) {
			lines.push(`Tools: ${inspection.tools.length ? inspection.tools.slice(0, 20).join(", ") : "none reported"}`);
			lines.push(
				`Skills: ${inspection.skills.length ? inspection.skills.slice(0, 20).join(", ") : "none reported"}`,
			);
			if (inspection.notice) lines.push(inspection.notice);
		}
		return {
			id: app.slug,
			label: app.name,
			alias: app.slug,
			hint: app.version ? `Executor app · ${app.slug} · ${app.version}` : `Executor app · ${app.slug}`,
			preview: lines.join("\n").slice(0, 4096),
			text: appReferenceText(app),
		};
	});
}

/** Extracts the local matching query from an actual inline query (supports typing `@executor:`). */
export function inlineQueryForApps(query: string): string {
	const trimmed = query.trim();
	return /^@?executor:/i.test(trimmed) ? trimmed.replace(/^@?executor:/i, "") : trimmed;
}

/** Local-only inline matching over cached apps: matches name, slug, or executor-prefixed slug. */
export function filterInlineApps(apps: readonly ExecutorApp[], query: string): ExecutorApp[] {
	const needle = inlineQueryForApps(query).toLowerCase();
	if (!needle) return apps.slice(0, 80);
	return apps
		.filter((app) =>
			[app.name, app.slug, `executor:${app.slug}`].some((field) => field.toLowerCase().includes(needle)),
		)
		.slice(0, 80);
}

/** Local-only inline items: filter before bounding to 80; alias is the app slug; text is the reference. */
export function inlineAppItems(apps: readonly ExecutorApp[], query: string): ContextItem[] {
	return filterInlineApps(apps, query).map((app) => ({
		id: app.slug,
		label: app.name,
		alias: app.slug,
		hint: `@executor:${app.slug}`,
		text: appReferenceText(app),
	}));
}

/** Whether an actual inline mount should lazily refresh its cache once (explicit separate consent required). */
export function shouldAutoRefreshInline(state: {
	readonly inline?: boolean;
	readonly optedIn: boolean;
	readonly refreshOptIn: boolean;
	readonly owner: boolean;
	readonly ready: boolean;
	readonly loadedAt: number;
	readonly expiresAt: number;
	readonly failed: boolean;
	readonly attempted: boolean;
	readonly now: number;
}): boolean {
	if (state.inline !== true || !state.optedIn || !state.refreshOptIn || !state.owner || !state.ready) return false;
	if (state.attempted || state.failed) return false;
	return state.loadedAt === 0 || !(Number.isSafeInteger(state.expiresAt) && state.expiresAt > state.now);
}
