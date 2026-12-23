// What the reader keeps about their sessions, held once by the window, and how it changes it.

import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import { type Held, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { MyTriage, type SessionGroup, type Triage } from "./contract.ts";

const READ = ["rows", "groups", "labels", "btwLinks"] as const;
const NO_PARAMS = {};
const NONE: never[] = [];

type Plain = Held<typeof MyTriage, typeof READ>["plain"];

export type TriageDesk = {
	readonly of: ReadonlyMap<string, Triage>;
	readonly groups: readonly SessionGroup[];
	/** Manual labels per session id. */
	readonly labelsOf: ReadonlyMap<string, readonly string[]>;
	/** Sorted unique labels across all sessions. */
	readonly allLabels: readonly string[];
	/** Map of parent session id → its active Side chat (BTW) session id. */
	readonly btwOf: ReadonlyMap<string, SessionId>;
	/** Set of all Side chat (BTW) session ids (hidden from main sidebar & Feed). */
	readonly btwSessionIds: ReadonlySet<string>;
	/** The sessions with a tab, in their order. */
	readonly tabs: readonly SessionId[];
	readonly set: (change: Parameters<Plain["set"]>[0]) => void;
	readonly setLabels: (session: SessionId, labels: readonly string[]) => void;
	readonly setBtw: (parent: SessionId, btw: SessionId | undefined) => Promise<boolean>;
	readonly saveGroup: (group: Parameters<Plain["saveGroup"]>[0]) => Promise<string | undefined>;
	readonly dropGroup: (id: string) => void;
	readonly error: string | undefined;
};

export function useTriage(): TriageDesk {
	const hold = useHeld(MyTriage, NO_PARAMS, READ);
	const mine = hold.kind === "ready" ? hold.held : undefined;
	const { overlap, error } = useAction(mine);
	const rows = mine?.data.rows ?? NONE;
	const groups = mine?.data.groups ?? NONE;
	const labels = mine?.data.labels ?? NONE;
	const btwLinks = mine?.data.btwLinks ?? NONE;
	const { labelsOf, allLabels } = useMemo(() => {
		const labelsOf = new Map<string, string[]>();
		const unique = new Set<string>();
		for (const row of labels) {
			const list = labelsOf.get(row.session);
			if (list === undefined) labelsOf.set(row.session, [row.label]);
			else list.push(row.label);
			unique.add(row.label);
		}
		for (const list of labelsOf.values()) list.sort((a, b) => a.localeCompare(b));
		const allLabels = [...unique].sort((a, b) => a.localeCompare(b));
		return { labelsOf, allLabels };
	}, [labels]);
	const { btwOf, btwSessionIds } = useMemo(() => {
		const btwOf = new Map<string, SessionId>();
		const btwSessionIds = new Set<string>();
		for (const link of btwLinks) {
			btwOf.set(link.parent, link.btw);
			btwSessionIds.add(link.btw);
		}
		return { btwOf, btwSessionIds };
	}, [btwLinks]);
	const of = useMemo(() => new Map(rows.map((row) => [row.session as string, row])), [rows]);
	return useMemo(() => {
		const run = <T>(call: (plain: Plain, ctx: Context) => Promise<T>) =>
			mine === undefined ? undefined : overlap((ctx) => call(mine.plain, ctx));
		return {
			of,
			groups,
			labelsOf,
			allLabels,
			btwOf,
			btwSessionIds,
			tabs: rows
				.filter(({ tab }) => tab > 0)
				.sort((a, b) => a.tab - b.tab)
				.map(({ session }) => session),
			set: (change) => void run((plain, ctx) => plain.set(change, ctx)),
			setLabels: (session, nextLabels) =>
				void run((plain, ctx) => plain.setLabels({ session, labels: [...nextLabels] }, ctx)),
			setBtw: async (parent, btw) => {
				const result = await run((plain, ctx) =>
					plain.setBtw(btw === undefined ? { parent } : { parent, btw }, ctx),
				);
				return result?.kind === "done";
			},
			saveGroup: async (group) => {
				const result = await run((plain, ctx) => plain.saveGroup(group, ctx));
				return result?.kind === "done" ? result.value.id : undefined;
			},
			dropGroup: (id) => void run((plain, ctx) => plain.dropGroup({ id }, ctx)),
			error: hold.kind === "failed" ? hold.error : error,
		};
	}, [rows, groups, of, labelsOf, allLabels, btwOf, btwSessionIds, mine, overlap, error, hold]);
}
