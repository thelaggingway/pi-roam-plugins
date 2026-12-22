// What the reader keeps about their sessions, held once by the window, and how it changes it.

import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import { type Held, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { MyTriage, type SessionGroup, type Triage } from "./contract.ts";

const READ = ["rows", "groups"] as const;
const NO_PARAMS = {};
const NONE: never[] = [];

type Plain = Held<typeof MyTriage, typeof READ>["plain"];

export type TriageDesk = {
	readonly of: ReadonlyMap<string, Triage>;
	readonly groups: readonly SessionGroup[];
	/** The sessions with a tab, in their order. */
	readonly tabs: readonly SessionId[];
	readonly set: (change: Parameters<Plain["set"]>[0]) => void;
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
	return useMemo(() => {
		const run = <T>(call: (plain: Plain, ctx: Context) => Promise<T>) =>
			mine === undefined ? undefined : overlap((ctx) => call(mine.plain, ctx));
		return {
			of: new Map(rows.map((row) => [row.session as string, row])),
			groups,
			tabs: rows
				.filter(({ tab }) => tab > 0)
				.sort((a, b) => a.tab - b.tab)
				.map(({ session }) => session),
			set: (change) => void run((plain, ctx) => plain.set(change, ctx)),
			saveGroup: async (group) => {
				const result = await run((plain, ctx) => plain.saveGroup(group, ctx));
				return result?.kind === "done" ? result.value.id : undefined;
			},
			dropGroup: (id) => void run((plain, ctx) => plain.dropGroup({ id }, ctx)),
			error: hold.kind === "failed" ? hold.error : error,
		};
	}, [rows, groups, mine, overlap, error, hold]);
}
