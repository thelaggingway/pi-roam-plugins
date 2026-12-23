// The app's piece of the address: a tab; on Machines one machine with its view, on Workspace one of its parts.

import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

export const TABS = [
	["machines", "Machines"],
	["snapshots", "Snapshots"],
	["ports", "Ports"],
	["secrets", "Secrets"],
	["ci", "CI"],
	["usage", "Usage"],
	["workspace", "Workspace"],
	["commands", "All commands"],
] as const;
export const VIEWS = [
	["overview", "Overview"],
	["run", "Run"],
	["processes", "Processes"],
	["files", "Files"],
	["secrets", "Secrets"],
	["access", "Access"],
	["logs", "Logs"],
	["settings", "Settings"],
	["commands", "All commands"],
] as const;
export const PARTS = [
	["team", "Team"],
	["access", "Access"],
	["webhooks", "Webhooks"],
	["identities", "Identities"],
	["account", "Sign-in"],
] as const;
export type Tab = (typeof TABS)[number][0];
export type View = (typeof VIEWS)[number][0];
export type Part = (typeof PARTS)[number][0];

export type Spot =
	| { readonly tab: Exclude<Tab, "workspace">; readonly machine?: undefined }
	| { readonly tab: "machines"; readonly machine: string; readonly view: View }
	| { readonly tab: "workspace"; readonly part: Part; readonly machine?: undefined };

export const START: Spot = { tab: "machines" };

/** The spot a press on `tab` goes to. */
export function spotOf(tab: Tab): Spot {
	return tab === "workspace" ? { tab, part: "team" } : { tab };
}

const oneIn = <K extends string>(all: readonly (readonly [K, string])[], key: string | undefined): K | undefined =>
	all.find(([one]) => one === key)?.[0];

export const instaboxRoute: RouteShape<Spot> = {
	parse: ([first, second, third, ...rest]) => {
		if (first === undefined) return { value: START, inner: [] };
		const tab = oneIn(TABS, first);
		if (tab === undefined || rest.length > 0) return undefined;
		if (second === undefined) return { value: spotOf(tab), inner: [] };
		if (tab === "workspace") {
			const part = oneIn(PARTS, second);
			return part === undefined || third !== undefined ? undefined : { value: { tab, part }, inner: [] };
		}
		if (tab !== "machines" || !/^[\w-]{1,200}$/.test(second)) return undefined;
		const view = third === undefined ? "overview" : oneIn(VIEWS, third);
		return view === undefined ? undefined : { value: { tab, machine: second, view }, inner: [] };
	},
	format: (spot) => {
		if (spot.tab === "workspace") return ["workspace", spot.part];
		if (spot.machine === undefined) return [spot.tab];
		return ["machines", spot.machine, ...(spot.view === "overview" ? [] : [spot.view])];
	},
};
