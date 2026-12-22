// The machine table's view: filtered by words and state, grouped, sorted. Pure, so it is tested without a page.

import type { Lifecycle, Machine } from "./contract.ts";

export const STATES = ["all", "running", "paused", "stopped", "problems"] as const;
export type StateFilter = (typeof STATES)[number];
export const SORTS = ["state", "name", "cost", "updated"] as const;
export type Sort = (typeof SORTS)[number];

export const RANK: Readonly<Record<Lifecycle, number>> = { error: 0, changing: 1, running: 2, paused: 3, stopped: 4 };

export type Group = { readonly key: string; readonly label: string; readonly machines: readonly Machine[] };

export function inState(machine: Machine, state: StateFilter): boolean {
	if (state === "all") return true;
	return state === "problems" ? machine.problems.length > 0 : machine.lifecycle === state;
}

/** Every word is somewhere in its name, id, template, user, state, labels or problems. */
export function matches(machine: Machine, query: string): boolean {
	const { name, id, template, user, lifecycle, labels, problems } = machine;
	const text = [
		name,
		id,
		template,
		user,
		lifecycle,
		...Object.entries(labels).flat(),
		...problems.map((one) => one.label),
	]
		.join("\n")
		.toLowerCase();
	return query
		.toLowerCase()
		.split(/\s+/)
		.every((word) => text.includes(word));
}

/** What machines can be grouped by: nothing, state, template, or a label two of them share a value of. */
export function groupings(machines: readonly Machine[]): readonly string[] {
	const seen = new Map<string, Map<string, number>>();
	for (const { labels } of machines)
		for (const [key, value] of Object.entries(labels)) {
			const values = seen.get(key) ?? new Map<string, number>();
			seen.set(key, values.set(value, (values.get(value) ?? 0) + 1));
		}
	const shared = [...seen].filter(([, values]) => [...values.values()].some((count) => count > 1)).map(([key]) => key);
	return ["none", "state", "template", ...shared.sort().map((key) => `label:${key}`)];
}

export function viewOf(
	machines: readonly Machine[],
	view: { readonly query: string; readonly state: StateFilter; readonly sort: Sort; readonly group: string },
	costs: ReadonlyMap<string, number>,
): readonly Group[] {
	const by: Record<Sort, (a: Machine, b: Machine) => number> = {
		state: (a, b) => RANK[a.lifecycle] - RANK[b.lifecycle],
		name: () => 0,
		cost: (a, b) => (costs.get(b.id) ?? 0) - (costs.get(a.id) ?? 0),
		updated: (a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0),
	};
	const rows = machines
		.filter((machine) => inState(machine, view.state) && matches(machine, view.query))
		.sort((a, b) => by[view.sort](a, b) || (a.name < b.name ? -1 : 1));
	if (view.group === "none") return [{ key: "all", label: "", machines: rows }];
	const groups = new Map<string, Machine[]>();
	for (const machine of rows) {
		const key = keyOf(machine, view.group);
		const group = groups.get(key);
		if (group === undefined) groups.set(key, [machine]);
		else group.push(machine);
	}
	return [...groups]
		.map(([key, found]) => ({ key, label: key === "" ? `No ${view.group.slice(6)}` : key, machines: found }))
		.sort((a, b) => Number(a.key === "") - Number(b.key === "") || (a.label < b.label ? -1 : 1));
}

function keyOf(machine: Machine, group: string): string {
	if (group === "state") return machine.lifecycle;
	if (group === "template") return machine.template;
	return machine.labels[group.slice("label:".length)] ?? "";
}
