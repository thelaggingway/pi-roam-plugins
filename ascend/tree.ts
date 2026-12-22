// The sidebar's list: which sessions show under the filters, in which sections, and which stand below another. Plain
// data in, plain data out, so it is tested without a page.

import type { Session } from "../shared/sessions/sessions.ts";
import type { SessionGroup, Triage } from "./contract.ts";

export const STATUSES = [
	["open", "Open"],
	["working", "Working"],
	["needs", "Needs you"],
	["settled", "Settled"],
	["archived", "Archived"],
] as const;
export type Status = (typeof STATUSES)[number][0];

/** "" of a place, group or machine: any. */
export type Filter = {
	readonly query: string;
	readonly status: Status;
	readonly project: string;
	readonly group: string;
	readonly machine: string;
};
export const NO_FILTER: Filter = { query: "", status: "open", project: "", group: "", machine: "" };

/** How many of its choices differ from what the list shows by itself; the search counts apart. */
export function filtersOn({ status, project, group, machine }: Filter): number {
	return [status !== "open", project !== "", group !== "", machine !== ""].filter(Boolean).length;
}

type Listed = Pick<Session, "id" | "name" | "project" | "projectName" | "state" | "answeredAt">;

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
	machineOf,
	filter,
	by,
	now,
}: {
	/** In the order they are listed. */
	readonly sessions: readonly S[];
	readonly triage: ReadonlyMap<string, Triage>;
	readonly groups: readonly SessionGroup[];
	readonly machineOf: (session: string) => string | undefined;
	readonly filter: Filter;
	readonly by: "none" | "project" | "group";
	readonly now: number;
}): Section<S>[] {
	const words = filter.query.toLowerCase().split(/\s+/);
	const groupOf = new Map(groups.map((group) => [group.id, group]));
	const fits = (session: S): boolean => {
		const kept = triage.get(session.id);
		const text = `${session.name} ${session.projectName}`.toLowerCase();
		const away = isAway(session, kept, now);
		return (
			words.every((word) => text.includes(word)) &&
			(filter.status === "settled"
				? away
				: filter.status === "working"
					? session.state === "working"
					: filter.status === "needs"
						? session.state === "waiting" || session.state === "failed"
						: // A search looks through what was put away too.
							!away || filter.query.trim() !== "") &&
			(filter.project === "" || session.project === filter.project) &&
			(filter.group === "" || kept?.group === filter.group) &&
			(filter.machine === "" || machineOf(session.id) === filter.machine)
		);
	};
	const known = new Set<string>(sessions.map(({ id }) => id));
	const below = new Map<string, S[]>();
	const tops: S[] = [];
	for (const session of sessions) {
		const parent = triage.get(session.id)?.parent ?? "";
		// A parent not listed (archived, not loaded yet) hides none of its own.
		if (parent === "" || !known.has(parent)) tops.push(session);
		else below.set(parent, [...(below.get(parent) ?? []), session]);
	}
	const nodes = tops.flatMap((session): Node<S>[] => {
		const children = (below.get(session.id) ?? []).filter(fits);
		// One that doesn't fit stands over a child that does, so the child is seen where it belongs.
		return fits(session) || children.length > 0 ? [{ session, children }] : [];
	});
	const pinned = nodes.filter(({ session }) => triage.get(session.id)?.pinned === true);
	const rest = nodes.filter(({ session }) => triage.get(session.id)?.pinned !== true);
	const sections: Section<S>[] = pinned.length === 0 ? [] : [{ key: "pinned", title: "Pinned", nodes: pinned }];
	if (by === "none") sections.push({ key: "rest", title: pinned.length === 0 ? "" : "Recent", nodes: rest });
	else {
		const held = new Map<string, { title: string; nodes: Node<S>[] }>();
		// Groups in their own order, the ones in none last; projects as their newest session comes.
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

/** The tab `step` away from `shown` among `tabs`, round the ends; the first when none shows. */
export function tabFrom<T>(tabs: readonly T[], shown: T | undefined, step: 1 | -1): T | undefined {
	const at = shown === undefined ? -1 : tabs.indexOf(shown);
	return at < 0 ? tabs[0] : tabs[(at + step + tabs.length) % tabs.length];
}
