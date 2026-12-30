// The sidebar's list: T3-fork-grade filtering (status, Last / Older than + custom duration + presets,
// multi-select machines/projects/groups/labels, saved lenses, and bulk Settle/Archive eligibility),
// nesting, and sectioning. Plain data in, plain data out, tested without DOM.

import type { Session } from "../shared/sessions/sessions.ts";
import type { SessionGroup, Triage } from "./contract.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const STATUSES = [
	["you", "For you"],
	["working", "Working"],
	["needs", "Needs you"],
	["idle", "Idle"],
	["settled", "Settled"],
	["archived", "Archived"],
] as const;
export type Status = (typeof STATUSES)[number][0];

export const TIME_PRESETS = ["all", "1h", "6h", "24h", "7d"] as const;
export type TimeWindow = (typeof TIME_PRESETS)[number] | "custom";
export type TimeDirection = "within" | "older";

const PRESET_MS: Record<Exclude<TimeWindow, "all" | "custom">, number> = {
	"1h": HOUR,
	"6h": 6 * HOUR,
	"24h": DAY,
	"7d": 7 * DAY,
};

/** Special group filter token matching sessions in no group. */
export const UNGROUPED_ID = "ungrouped";

/**
 * Parses a custom duration string into milliseconds.
 * Bare numbers default to hours ("3" -> 3h). Supports m/min/h/hr/d/day ("30m", "12h", "3d").
 */
export function parseCustomDurationMs(raw: string): number | null {
	const trimmed = raw.trim().toLowerCase();
	if (trimmed === "") return null;
	const match = /^(\d+(?:\.\d+)?)\s*(m|min|mins|h|hr|hrs|d|day|days)?$/.exec(trimmed);
	if (match === null) return null;
	const value = Number.parseFloat(match[1] ?? "");
	if (!Number.isFinite(value) || value <= 0) return null;
	const unit = match[2] ?? "h";
	if (unit.startsWith("m")) return value * MINUTE;
	if (unit.startsWith("d")) return value * DAY;
	return value * HOUR;
}

export function resolveTimeWindowMs(timeWindow: TimeWindow, customHours: string): number | null {
	if (timeWindow === "all") return null;
	if (timeWindow === "custom") return parseCustomDurationMs(customHours);
	return PRESET_MS[timeWindow] ?? null;
}

/**
 * Checks whether a session matches the active time filter (`Last` vs `Older than`).
 * Working sessions use `nowMs` as effective activity so cleanup sweeps (`Older than`) never catch live work.
 */
export function matchesTimeWindow(
	activityAtMs: number,
	timeWindow: TimeWindow,
	customHours: string,
	timeDirection: TimeDirection,
	nowMs: number,
	isWorking = false,
): boolean {
	const windowMs = resolveTimeWindowMs(timeWindow, customHours);
	if (windowMs === null) return true;
	const effectiveMs = isWorking ? nowMs : activityAtMs;
	const cutoff = nowMs - windowMs;
	return timeDirection === "older" ? effectiveMs <= cutoff : effectiveMs >= cutoff;
}

export function formatTimeFilterChip(
	timeWindow: TimeWindow,
	customHours: string,
	timeDirection: TimeDirection,
): string {
	const trimmed = customHours.trim();
	const unitLabel = timeWindow === "custom" ? `${trimmed}${/^\d+(\.\d+)?$/.test(trimmed) ? "h" : ""}` : timeWindow;
	return timeDirection === "older" ? `older than ${unitLabel}` : `last ${unitLabel}`;
}

export type Filter = {
	readonly query: string;
	readonly statuses: readonly Status[];
	readonly timeWindow: TimeWindow;
	readonly timeDirection: TimeDirection;
	readonly customHours: string;
	readonly projects: readonly string[];
	readonly groups: readonly string[];
	readonly labels: readonly string[];
	readonly machines: readonly string[];
	readonly vmOnly?: boolean;
};

export const NO_FILTER: Filter = {
	query: "",
	statuses: [],
	timeWindow: "all",
	timeDirection: "within",
	customHours: "",
	projects: [],
	groups: [],
	labels: [],
	machines: [],
	vmOnly: false,
};

/** How many active filter dimensions differ from default; search query counts apart. */
export function filtersOn(filter: Filter): number {
	const hasTime = resolveTimeWindowMs(filter.timeWindow, filter.customHours) !== null;
	return [
		filter.statuses.length > 0,
		hasTime,
		filter.projects.length > 0,
		filter.groups.length > 0,
		filter.labels.length > 0,
		filter.machines.length > 0,
		filter.vmOnly === true,
	].filter(Boolean).length;
}

type Listed = Pick<Session, "id" | "name" | "project" | "projectName" | "state" | "answeredAt"> & {
	readonly at?: number;
};

/** An answer breaks a settlement. Only a failure or a request interrupts a snooze. */
export function isAway({ state, answeredAt }: Listed, triage: Triage | undefined, now: number): boolean {
	if (triage === undefined || state === "waiting") return false;
	if (triage.snoozedUntil > now) return state !== "failed";
	return state !== "working" && triage.settledAt > 0 && answeredAt <= triage.settledAt;
}

/** Classifies a non-archived session into its multi-select status bucket. */
export function sessionStatusOf(
	session: Listed,
	kept: Triage | undefined,
	now: number,
): Exclude<Status, "archived" | "you"> {
	if (isAway(session, kept, now)) return "settled";
	if (session.state === "working") return "working";
	if (session.state === "waiting" || session.state === "failed") return "needs";
	return "idle";
}

export type Node<S> = { readonly session: S; readonly children: readonly S[] };
export type Section<S> = { readonly key: string; readonly title: string; readonly nodes: readonly Node<S>[] };

/** Tests whether a single session directly matches the active sidebar filter. */
export function matchesSessionFilter<S extends Listed>(
	{
		session,
		triage,
		labelsOf,
		machineOf,
		vmMachines,
		filter,
		now,
	}: {
		readonly session: S;
		readonly triage: ReadonlyMap<string, Triage>;
		readonly labelsOf?: ReadonlyMap<string, readonly string[]>;
		readonly machineOf: (session: string) => string | undefined;
		readonly vmMachines?: ReadonlySet<string>;
		readonly filter: Filter;
		readonly now: number;
	},
	words: readonly string[] = filter.query.toLowerCase().split(/\s+/).filter(Boolean),
): boolean {
	const kept = triage.get(session.id);
	const sessionLabels = labelsOf?.get(session.id) ?? [];
	if (words.length > 0) {
		const text = `${session.name} ${session.projectName} ${sessionLabels.join(" ")}`.toLowerCase();
		if (!words.every((word) => text.includes(word))) return false;
	}
	const away = isAway(session, kept, now);

	const machine = filter.vmOnly || filter.machines.length > 0 ? machineOf(session.id) : undefined;
	const touched = session.at ?? session.answeredAt;
	const groupId = kept?.group ?? "";
	const matchesGroup =
		filter.groups.length === 0 ||
		filter.groups.some((selected) => (selected === UNGROUPED_ID ? groupId === "" : groupId === selected));
	const matchesLabel =
		filter.labels.length === 0 || filter.labels.some((selected) => sessionLabels.includes(selected));
	const matchesStatus =
		filter.statuses.length === 0
			? !away || words.length > 0
			: filter.statuses.includes(sessionStatusOf(session, kept, now)) ||
				(filter.statuses.includes("you") && !away && (session.state !== "quiet" || kept?.unread === true));
	return (
		matchesTimeWindow(
			touched,
			filter.timeWindow,
			filter.customHours,
			filter.timeDirection,
			now,
			session.state === "working",
		) &&
		matchesStatus &&
		(filter.projects.length === 0 || filter.projects.includes(session.project)) &&
		matchesGroup &&
		matchesLabel &&
		(filter.machines.length === 0 || (machine !== undefined && filter.machines.includes(machine))) &&
		(filter.vmOnly !== true || (machine !== undefined && (vmMachines?.has(machine) ?? false)))
	);
}

/** Returns only sessions that directly match `filter` (never pulling in non-matching parents). */
export function matchedSessionsOf<S extends Listed>(args: {
	readonly sessions: readonly S[];
	readonly triage: ReadonlyMap<string, Triage>;
	readonly labelsOf?: ReadonlyMap<string, readonly string[]>;
	readonly machineOf: (session: string) => string | undefined;
	readonly vmMachines?: ReadonlySet<string>;
	readonly filter: Filter;
	readonly now: number;
}): S[] {
	const words = args.filter.query.toLowerCase().split(/\s+/).filter(Boolean);
	return args.sessions.filter((session) =>
		matchesSessionFilter(
			{
				session,
				triage: args.triage,
				labelsOf: args.labelsOf,
				machineOf: args.machineOf,
				vmMachines: args.vmMachines,
				filter: args.filter,
				now: args.now,
			},
			words,
		),
	);
}

export type SectionMode = "none" | "project" | "environment" | "date" | "group";

export function dateBucketOf(atMs: number, nowMs: number): { readonly key: string; readonly title: string } {
	const nowDate = new Date(nowMs);
	const startOfToday = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
	if (atMs >= startOfToday) return { key: "date:today", title: "Today" };
	if (atMs >= startOfToday - DAY) return { key: "date:yesterday", title: "Yesterday" };
	if (atMs >= startOfToday - 7 * DAY) return { key: "date:week", title: "This week" };
	return { key: "date:older", title: "Older" };
}

export function sectionsOf<S extends Listed>(
	args: Parameters<typeof matchedSessionsOf<S>>[0] & {
		readonly groups: readonly SessionGroup[];
		readonly by: SectionMode;
		readonly machineLabelOf?: (machineId: string | undefined) => string;
	},
	matched: readonly S[] = matchedSessionsOf(args),
): Section<S>[] {
	const { sessions, triage, groups, by, filter, now, machineOf, machineLabelOf } = args;
	const groupOf = new Map(groups.map((group) => [group.id, group]));
	// A matching child can show its parent without making that parent a bulk-action candidate.
	const direct = new Set(matched);
	const fits = (session: S) => direct.has(session);
	const known = new Set<string>(sessions.map(({ id }) => id));
	const below = new Map<string, S[]>();
	const tops: S[] = [];
	for (const session of sessions) {
		const parent = triage.get(session.id)?.parent ?? "";
		if (parent === "" || !known.has(parent)) tops.push(session);
		else {
			const siblings = below.get(parent);
			if (siblings === undefined) below.set(parent, [session]);
			else siblings.push(session);
		}
	}
	const nodes = tops.flatMap((session): Node<S>[] => {
		const children = (below.get(session.id) ?? []).filter(fits);
		return fits(session) || children.length > 0 ? [{ session, children }] : [];
	});
	const isNeedsNode = ({ session, children }: Node<S>) =>
		session.state === "waiting" ||
		session.state === "failed" ||
		children.some((child) => child.state === "waiting" || child.state === "failed");
	const isWorkingNode = ({ session, children }: Node<S>) =>
		session.state === "working" || children.some((child) => child.state === "working");
	const promoteAttention = filter.statuses.length === 0;
	const pinned = nodes.filter(({ session }) => triage.get(session.id)?.pinned === true);
	const unpinned = nodes.filter(({ session }) => triage.get(session.id)?.pinned !== true);
	const needs = promoteAttention ? unpinned.filter(isNeedsNode) : [];
	const afterNeeds = promoteAttention ? unpinned.filter((node) => !isNeedsNode(node)) : unpinned;
	const working = afterNeeds.filter(isWorkingNode);
	const rest = afterNeeds.filter((node) => !isWorkingNode(node));
	const sections: Section<S>[] = [];
	if (needs.length > 0) sections.push({ key: "needs", title: "Needs you", nodes: needs });
	if (pinned.length > 0) sections.push({ key: "pinned", title: "Pinned", nodes: pinned });
	if (working.length > 0) sections.push({ key: "working", title: "Working", nodes: working });
	if (by === "none")
		sections.push({
			key: "rest",
			title: needs.length === 0 && pinned.length === 0 && working.length === 0 ? "" : "Recent",
			nodes: rest,
		});
	else if (by === "date") {
		const order = [
			{ key: "date:today", title: "Today", nodes: [] as Node<S>[] },
			{ key: "date:yesterday", title: "Yesterday", nodes: [] as Node<S>[] },
			{ key: "date:week", title: "This week", nodes: [] as Node<S>[] },
			{ key: "date:older", title: "Older", nodes: [] as Node<S>[] },
		];
		const map = new Map(order.map((bucket) => [bucket.key, bucket]));
		for (const node of rest) {
			const at = node.session.at ?? node.session.answeredAt;
			const bucket = dateBucketOf(at, now);
			map.get(bucket.key)?.nodes.push(node);
		}
		for (const bucket of order) sections.push(bucket);
	} else if (by === "environment") {
		const held = new Map<string, { title: string; nodes: Node<S>[] }>();
		for (const node of rest) {
			const machineId = machineOf(node.session.id);
			const key = machineId ?? "local";
			const title = machineLabelOf ? machineLabelOf(machineId) : (machineId ?? "This device");
			const section = held.get(key) ?? { title, nodes: [] };
			section.nodes.push(node);
			held.set(key, section);
		}
		for (const [key, section] of held) sections.push({ key: `env:${key}`, ...section });
	} else {
		const held = new Map<string, { title: string; nodes: Node<S>[] }>();
		if (by === "group") for (const { id, name } of groups) held.set(id, { title: name, nodes: [] });
		if (by === "group") held.set("", { title: "No group", nodes: [] });
		for (const node of rest) {
			const { id, project, projectName } = node.session;
			const group = groupOf.get(triage.get(id)?.group ?? "")?.id ?? "";
			const key = by === "group" ? group : project;
			const label =
				by === "project" && (projectName === "" || projectName === "No project") ? "No project" : projectName;
			const section = held.get(key) ?? { title: label, nodes: [] };
			section.nodes.push(node);
			held.set(key, section);
		}
		const entries = [...held.entries()];
		if (by === "project") {
			// Real projects first, No project at the bottom.
			entries.sort(([, a], [, b]) => {
				if (a.title === "No project" && b.title !== "No project") return 1;
				if (b.title === "No project" && a.title !== "No project") return -1;
				return 0;
			});
		}
		for (const [key, section] of entries) sections.push({ key: `${by}:${key}`, ...section });
	}
	return sections.filter((section) => section.nodes.length > 0);
}

export type BulkEligibilityResult<S> = {
	readonly eligible: S[];
	readonly skippedPinned: number;
	readonly skippedWorking: number;
	readonly skippedAlready: number;
};

/**
 * Computes eligible sessions for bulk Settle / Archive from directly matched candidates.
 * Safely excludes pinned sessions, working/waiting sessions, parents with ANY working/waiting child
 * across `allSessions` (even if that child was filtered out of `candidates`), and already-settled sessions.
 */
export function filterBulkEligibleSessions<S extends Listed>(
	candidates: readonly S[],
	action: "settle" | "archive",
	triage: ReadonlyMap<string, Triage>,
	now: number,
	allSessions: readonly S[] = candidates,
): BulkEligibilityResult<S> {
	const parentsWithWorkingChild = new Set<string>();
	for (const session of allSessions) {
		if (session.state === "working" || session.state === "waiting") {
			const parent = triage.get(session.id)?.parent ?? "";
			if (parent !== "") parentsWithWorkingChild.add(parent);
		}
	}
	const eligible: S[] = [];
	let skippedPinned = 0;
	let skippedWorking = 0;
	let skippedAlready = 0;
	for (const session of candidates) {
		const kept = triage.get(session.id);
		if (kept?.pinned === true) {
			skippedPinned++;
			continue;
		}
		if (session.state === "working" || session.state === "waiting" || parentsWithWorkingChild.has(session.id)) {
			skippedWorking++;
			continue;
		}
		if (action === "settle" && isAway(session, kept, now)) {
			skippedAlready++;
			continue;
		}
		eligible.push(session);
	}
	return { eligible, skippedPinned, skippedWorking, skippedAlready };
}

/** Filters ACP sessions by query, status, time window, project, group, labels, and triage away state. */
export function filterAcpSessions<
	T extends {
		readonly id?: string;
		readonly workspace?: string;
		readonly projectName?: string;
		readonly name: string;
		readonly harness: string;
		readonly model: string;
		readonly folder: string;
		readonly updatedAt?: number;
		readonly state: "waiting" | "failed" | "working" | "quiet";
	},
>(
	items: readonly T[],
	filter: Filter,
	now = Date.now(),
	triage?: ReadonlyMap<string, Triage>,
	labelsOf?: ReadonlyMap<string, readonly string[]>,
	thisDeviceMachineId?: string,
): T[] {
	if (filter.vmOnly === true) return [];
	if (filter.machines.length > 0 && (!thisDeviceMachineId || !filter.machines.includes(thisDeviceMachineId))) {
		return [];
	}
	const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
	const wantsSettled = filter.statuses.includes("settled");
	const matched = items.filter((item) => {
		const kept = item.id === undefined ? undefined : triage?.get(item.id);
		const away =
			kept !== undefined &&
			item.state === "quiet" &&
			(kept.snoozedUntil > now || (kept.settledAt > 0 && (item.updatedAt ?? 0) <= kept.settledAt));
		if (away && !wantsSettled && words.length === 0) return false;
		if (filter.projects.length > 0 && (item.workspace === undefined || !filter.projects.includes(item.workspace)))
			return false;
		if (filter.groups.length > 0) {
			const groupKey = (kept?.group ?? "") === "" ? UNGROUPED_ID : kept!.group;
			if (!filter.groups.includes(groupKey)) return false;
		}
		if (filter.labels.length > 0) {
			const rowLabels = item.id === undefined ? [] : (labelsOf?.get(item.id) ?? []);
			if (!filter.labels.some((wanted) => rowLabels.includes(wanted))) return false;
		}
		if (
			!matchesTimeWindow(
				item.updatedAt ?? 0,
				filter.timeWindow,
				filter.customHours,
				filter.timeDirection,
				now,
				item.state === "working",
			)
		)
			return false;
		const itemStatus: Exclude<Status, "archived"> = away
			? "settled"
			: item.state === "working"
				? "working"
				: item.state === "waiting" || item.state === "failed"
					? "needs"
					: "idle";
		if (
			filter.statuses.length > 0 &&
			!filter.statuses.includes(itemStatus) &&
			!(filter.statuses.includes("you") && itemStatus !== "idle" && itemStatus !== "settled")
		)
			return false;
		if (words.length === 0) return true;
		const rowLabels = item.id === undefined ? [] : (labelsOf?.get(item.id) ?? []);
		const hay =
			`${item.name} ${item.projectName ?? ""} ${item.harness} ${item.model} ${item.folder} ${rowLabels.join(" ")} acp`.toLowerCase();
		return words.every((word) => hay.includes(word));
	});
	if (triage === undefined) return matched;
	return [...matched].sort((a, b) => {
		const aPin = a.id !== undefined && triage.get(a.id)?.pinned === true ? 1 : 0;
		const bPin = b.id !== undefined && triage.get(b.id)?.pinned === true ? 1 : 0;
		if (aPin !== bPin) return bPin - aPin;
		return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
	});
}

/** The tab `step` away from `shown` among `tabs`, round the ends; the first when none shows. */
export function tabFrom<T>(tabs: readonly T[], shown: T | undefined, step: 1 | -1): T | undefined {
	const at = shown === undefined ? -1 : tabs.indexOf(shown);
	return at < 0 ? tabs[0] : tabs[(at + step + tabs.length) % tabs.length];
}
