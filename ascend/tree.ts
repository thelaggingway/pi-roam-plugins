// The sidebar's list: which sessions show under the filters (status, time window, project, group, label, machine, VM),
// in which sections, and which stand below another. Plain data in, plain data out, so it is tested without a page.

import type { Session } from "../shared/sessions/sessions.ts";
import type { SessionGroup, Triage } from "./contract.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const STATUSES = [
	["open", "Open"],
	["working", "Working"],
	["needs", "Needs you"],
	["settled", "Settled"],
	["archived", "Archived"],
] as const;
export type Status = (typeof STATUSES)[number][0];

export const TIME_WINDOWS = [
	["all", "Any time", Number.POSITIVE_INFINITY],
	["1h", "1h", HOUR],
	["6h", "6h", 6 * HOUR],
	["24h", "24h", DAY],
	["3d", "3d", 3 * DAY],
	["7d", "7d", 7 * DAY],
	["30d", "30d", 30 * DAY],
] as const;
export type TimeWindow = (typeof TIME_WINDOWS)[number][0];

export function windowMsOf(window: TimeWindow): number {
	return TIME_WINDOWS.find(([key]) => key === window)?.[2] ?? Number.POSITIVE_INFINITY;
}

/** "" of a place, group, label or machine: any. `window`: `"all"` = any time. `vmOnly`: Fleet InstaBox VMs only. */
export type Filter = {
	readonly query: string;
	readonly status: Status;
	readonly window: TimeWindow;
	readonly project: string;
	readonly group: string;
	readonly label: string;
	readonly machine: string;
	readonly vmOnly?: boolean;
};
export const NO_FILTER: Filter = {
	query: "",
	status: "open",
	window: "all",
	project: "",
	group: "",
	label: "",
	machine: "",
	vmOnly: false,
};

/** How many of its choices differ from what the list shows by itself; the search counts apart. */
export function filtersOn({ status, window, project, group, label, machine, vmOnly }: Filter): number {
	return [
		status !== "open",
		window !== "all",
		project !== "",
		group !== "",
		label !== "",
		machine !== "",
		vmOnly === true,
	].filter(Boolean).length;
}

type Listed = Pick<Session, "id" | "name" | "project" | "projectName" | "state" | "answeredAt"> & {
	readonly at?: number;
};

/** Out of the way: settled with no answer since, or snoozed; never while it works or asks for someone. */
export function isAway({ state, answeredAt }: Listed, triage: Triage | undefined, now: number): boolean {
	if (triage === undefined || state === "waiting" || state === "working") return false;
	return (triage.settledAt > 0 && answeredAt <= triage.settledAt) || triage.snoozedUntil > now;
}

export type Node<S> = { readonly session: S; readonly children: readonly S[] };
export type Section<S> = { readonly key: string; readonly title: string; readonly nodes: readonly Node<S>[] };

export function sectionsOf<S extends Listed>({
	sessions,
	triage,
	groups,
	labelsOf,
	machineOf,
	vmMachines,
	filter,
	by,
	now,
}: {
	/** In the order they are listed. */
	readonly sessions: readonly S[];
	readonly triage: ReadonlyMap<string, Triage>;
	readonly groups: readonly SessionGroup[];
	readonly labelsOf?: ReadonlyMap<string, readonly string[]>;
	readonly machineOf: (session: string) => string | undefined;
	readonly vmMachines?: ReadonlySet<string>;
	readonly filter: Filter;
	readonly by: "none" | "project" | "group";
	readonly now: number;
}): Section<S>[] {
	const words = filter.query.toLowerCase().split(/\s+/);
	const groupOf = new Map(groups.map((group) => [group.id, group]));
	const spanMs = windowMsOf(filter.window);
	const since = Number.isFinite(spanMs) ? now - spanMs : Number.NEGATIVE_INFINITY;
	const fits = (session: S): boolean => {
		const kept = triage.get(session.id);
		const sessionLabels = labelsOf?.get(session.id) ?? [];
		const text = `${session.name} ${session.projectName} ${sessionLabels.join(" ")}`.toLowerCase();
		const away = isAway(session, kept, now);
		const machine = machineOf(session.id);
		const touched = session.at ?? session.answeredAt;
		return (
			words.every((word) => text.includes(word)) &&
			(filter.window === "all" || touched >= since) &&
			(filter.status === "settled"
				? away
				: filter.status === "working"
					? session.state === "working"
					: filter.status === "needs"
						? session.state === "waiting" || session.state === "failed"
						: !away || filter.query.trim() !== "") &&
			(filter.project === "" || session.project === filter.project) &&
			(filter.group === "" || kept?.group === filter.group) &&
			(filter.label === "" || sessionLabels.includes(filter.label)) &&
			(filter.machine === "" || machine === filter.machine) &&
			(filter.vmOnly !== true || (machine !== undefined && (vmMachines?.has(machine) ?? false)))
		);
	};
	const known = new Set<string>(sessions.map(({ id }) => id));
	const below = new Map<string, S[]>();
	const tops: S[] = [];
	for (const session of sessions) {
		const parent = triage.get(session.id)?.parent ?? "";
		if (parent === "" || !known.has(parent)) tops.push(session);
		else below.set(parent, [...(below.get(parent) ?? []), session]);
	}
	const nodes = tops.flatMap((session): Node<S>[] => {
		const children = (below.get(session.id) ?? []).filter(fits);
		return fits(session) || children.length > 0 ? [{ session, children }] : [];
	});
	const pinned = nodes.filter(({ session }) => triage.get(session.id)?.pinned === true);
	const rest = nodes.filter(({ session }) => triage.get(session.id)?.pinned !== true);
	const sections: Section<S>[] = pinned.length === 0 ? [] : [{ key: "pinned", title: "Pinned", nodes: pinned }];
	if (by === "none") sections.push({ key: "rest", title: pinned.length === 0 ? "" : "Recent", nodes: rest });
	else {
		const held = new Map<string, { title: string; nodes: Node<S>[] }>();
		if (by === "group") for (const { id, name } of groups) held.set(id, { title: name, nodes: [] });
		if (by === "group") held.set("", { title: "No group", nodes: [] });
		for (const node of rest) {
			const { id, project, projectName } = node.session;
			const group = groupOf.get(triage.get(id)?.group ?? "")?.id ?? "";
			const key = by === "group" ? group : project;
			const section = held.get(key) ?? { title: projectName, nodes: [] };
			section.nodes.push(node);
			held.set(key, section);
		}
		for (const [key, section] of held) sections.push({ key: `${by}:${key}`, ...section });
	}
	return sections.filter((section) => section.nodes.length > 0);
}

/** Filters ACP sessions by query, status, and time window so they live seamlessly in Ascend's single sidebar list. */
export function filterAcpSessions<
	T extends {
		readonly name: string;
		readonly harness: string;
		readonly model: string;
		readonly folder: string;
		readonly updatedAt?: number;
		readonly state: "waiting" | "failed" | "working" | "quiet";
	},
>(items: readonly T[], filter: Filter, now = Date.now()): T[] {
	if (filter.status === "archived" || filter.status === "settled" || filter.vmOnly === true) return [];
	if (filter.project !== "" || filter.group !== "" || filter.label !== "" || filter.machine !== "") return [];
	const spanMs = windowMsOf(filter.window);
	const since = Number.isFinite(spanMs) ? now - spanMs : Number.NEGATIVE_INFINITY;
	const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
	return items.filter((item) => {
		if (filter.window !== "all" && (item.updatedAt ?? 0) < since) return false;
		if (filter.status === "working" && item.state !== "working") return false;
		if (filter.status === "needs" && item.state !== "waiting" && item.state !== "failed") return false;
		if (words.length === 0) return true;
		const hay = `${item.name} ${item.harness} ${item.model} ${item.folder} acp`.toLowerCase();
		return words.every((word) => hay.includes(word));
	});
}

/** The tab `step` away from `shown` among `tabs`, round the ends; the first when none shows. */
export function tabFrom<T>(tabs: readonly T[], shown: T | undefined, step: 1 | -1): T | undefined {
	const at = shown === undefined ? -1 : tabs.indexOf(shown);
	return at < 0 ? tabs[0] : tabs[(at + step + tabs.length) % tabs.length];
}
