// What people keep about their sessions, in two tables: a row per person and session, a row per person and group. A row
// that says nothing any more is deleted, and a session removed for good takes its rows with it.

import {
	allow,
	and,
	constant,
	deny,
	eq,
	type FacetHost,
	int,
	invalid,
	method,
	obj,
	or,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import type { SessionRemovedStep } from "@earendil-works/pi-roam/v1/server/sessions";
import {
	BTW_CHANGE,
	BtwLink,
	COLORS,
	GROUP_CHANGE,
	LABELS_CHANGE,
	MyTriage,
	SessionGroup,
	SessionLabel,
	TRIAGE_CHANGE,
	TRIAGE_FIELDS,
	Triage,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { ascendPlugin } from "./plugin.ts";

const { session, pinned, unread, settledAt, snoozedUntil, group, parent, tab } = TRIAGE_FIELDS;
const Rows = ascendPlugin.table("triage", {
	version: 1,
	columns: { person: PersonId, session, pinned, unread, settledAt, snoozedUntil, group, parent, tab },
	key: ["person", "session"],
	indexes: { by_session: ["session"] },
});
const Groups = ascendPlugin.table("groups", {
	version: 1,
	columns: { person: PersonId, id: str(), name: str(), color: str(), madeAt: int() },
	key: ["person", "id"],
});
const SessionLabels = ascendPlugin.table("session-labels", {
	version: 1,
	columns: { person: PersonId, session: SessionId, label: str() },
	key: ["person", "session", "label"],
	indexes: { by_session: ["session"] },
});
const BtwLinks = ascendPlugin.table("btw-links", {
	version: 1,
	columns: { person: PersonId, parent: SessionId, btw: SessionId },
	key: ["person", "parent"],
	indexes: { by_btw: ["btw"] },
});
const TRIAGE = Object.keys(TRIAGE_FIELDS) as (keyof Triage)[];

/** The most sessions one person keeps something about; past it the oldest say nothing on the page. */
const ROWS_MAX = 2000;
const GROUPS_MAX = 50;
const LABELS_MAX = 4000;
const BTW_MAX = 500;

const TriageStore = ascendPlugin.local("triage-store", {
	version: 1,
	params: {},
	members: {
		rows: queries(Triage, { of: obj({ person: PersonId }) }),
		groups: queries(SessionGroup, { of: obj({ person: PersonId }) }),
		labels: queries(SessionLabel, { of: obj({ person: PersonId }) }),
		btwLinks: queries(BtwLink, { of: obj({ person: PersonId }) }),
		set: method(obj({ person: PersonId, ...TRIAGE_CHANGE })),
		setLabels: method(obj({ person: PersonId, ...LABELS_CHANGE })),
		setBtw: method(obj({ person: PersonId, ...BTW_CHANGE })),
		saveGroup: method(obj({ person: PersonId, ...GROUP_CHANGE }), obj({ id: str() })),
		dropGroup: method(obj({ person: PersonId, id: str() })),
		forget: method(obj({ session: SessionId })),
	},
});

const nothing = (session: SessionId): Triage => ({
	session,
	pinned: false,
	unread: false,
	settledAt: 0,
	snoozedUntil: 0,
	group: "",
	parent: "",
	tab: 0,
});
/** Whether a row says anything but whose and of what it is. */
const says = (row: Triage) => TRIAGE.some((field) => field !== "session" && Boolean(row[field]));

export function serveTriage(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TriageStore, (_params, self) => {
		const rows = self.table(Rows);
		const groups = self.table(Groups);
		const labelsTable = self.table(SessionLabels);
		const btwTable = self.table(BtwLinks);
		return {
			rows: self.queries(
				rows,
				{ reads: TRIAGE, map: (row) => row },
				{ of: ({ person }: { person: PersonId }) => query(Rows).where((row) => eq(row.person, person)) },
			),
			groups: self.queries(
				groups,
				{
					reads: ["id", "name", "color"],
					// Kept as text: a colour a later version drops reads as gray.
					map: ({ id, name, color }): SessionGroup => ({
						id,
						name,
						color: COLORS.find((one) => one === color) ?? "gray",
					}),
				},
				{
					of: ({ person }: { person: PersonId }) =>
						query(Groups)
							.where((row) => eq(row.person, person))
							.orderBy((row) => row.madeAt, "asc"),
				},
			),
			labels: self.queries(
				labelsTable,
				{ reads: ["session", "label"], map: ({ session, label }): SessionLabel => ({ session, label }) },
				{ of: ({ person }: { person: PersonId }) => query(SessionLabels).where((row) => eq(row.person, person)) },
			),
			btwLinks: self.queries(
				btwTable,
				{ reads: ["parent", "btw"], map: ({ parent, btw }): BtwLink => ({ parent, btw }) },
				{ of: ({ person }: { person: PersonId }) => query(BtwLinks).where((row) => eq(row.person, person)) },
			),
			set: ({ person, session, settled, tab, ...change }, ctx) =>
				self.tx(async (tx) => {
					const old = await tx.get(rows, { person, session });
					const mine: Triage[] = [];
					// Only a nest and a tab look at the person's other sessions.
					if (change.parent || tab === true)
						for await (const row of tx.rows(
							rows,
							query(Rows).where((row) => eq(row.person, person)),
						))
							mine.push(row);
					if (change.parent) {
						const above = mine.find((row) => row.session === change.parent);
						if (
							change.parent === session ||
							(above?.parent ?? "") !== "" ||
							mine.some((row) => row.parent === session)
						)
							throw invalid("args", "ascend: sessions nest one level deep", {
								message: messages.message("oneLevel"),
							});
					}
					if (change.group && (await tx.get(groups, { person, id: change.group })) === undefined)
						throw invalid("args", "ascend: no such group");
					const next: Triage = {
						...nothing(session),
						...old,
						...Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined)),
						...(settled === undefined ? {} : { settledAt: settled ? Date.now() : 0 }),
						...(tab === undefined
							? {}
							: { tab: tab ? old?.tab || Math.max(0, ...mine.map((row) => row.tab)) + 1 : 0 }),
					};
					if (says(next)) tx.put(rows, { ...next, person });
					else if (old !== undefined) tx.delete(rows, { person, session });
					return null;
				}, ctx),
			setLabels: ({ person, session, labels }, ctx) =>
				self.tx(async (tx) => {
					const clean: string[] = [];
					const seen = new Set<string>();
					for (const raw of labels) {
						const trimmed = raw.trim().replace(/^#+/, "").slice(0, 32);
						if (trimmed === "") continue;
						const key = trimmed.toLowerCase();
						if (seen.has(key)) continue;
						seen.add(key);
						clean.push(trimmed);
					}
					tx.deleteWhere(labelsTable, (row) => and(eq(row.person, person), eq(row.session, session)));
					for (const label of clean) tx.put(labelsTable, { person, session, label });
					return null;
				}, ctx),
			setBtw: ({ person, parent, btw }, ctx) =>
				self.tx(async (tx) => {
					if (btw === undefined) tx.delete(btwTable, { person, parent });
					else tx.put(btwTable, { person, parent, btw });
					return null;
				}, ctx),
			saveGroup: ({ person, id, name, color }, ctx) =>
				self.tx(async (tx) => {
					const old = id === undefined ? undefined : await tx.get(groups, { person, id });
					if (id !== undefined && old === undefined) throw invalid("args", "ascend: no such group");
					let count = 0;
					for await (const _ of tx.rows(
						groups,
						query(Groups).where((row) => eq(row.person, person)),
					))
						count++;
					if (old === undefined && count >= GROUPS_MAX)
						throw invalid("args", "ascend: too many groups", { message: messages.message("manyGroups") });
					const row = {
						person,
						id: old?.id ?? uuidv7(),
						name: name.trim(),
						color,
						madeAt: old?.madeAt ?? Date.now(),
					};
					tx.put(groups, row);
					return { id: row.id };
				}, ctx),
			dropGroup: ({ person, id }, ctx) =>
				self.tx(async (tx) => {
					const held: (Triage & { person: PersonId })[] = [];
					for await (const row of tx.rows(
						rows,
						query(Rows).where((row) => eq(row.person, person)),
					))
						if (row.group === id) held.push(row);
					for (const row of held) {
						const next = { ...row, group: "" };
						if (says(next)) tx.put(rows, next);
						else tx.delete(rows, { person, session: row.session });
					}
					tx.delete(groups, { person, id });
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(rows, (row) => eq(row.session, session));
					tx.deleteWhere(labelsTable, (row) => eq(row.session, session));
					tx.deleteWhere(btwTable, (row) => or(eq(row.parent, session), eq(row.btw, session)));
					return null;
				}, ctx),
		};
	});
	host.serve(
		MyTriage,
		(_params, _principal, { person }, self) => {
			const store = self.get(TriageStore, {});
			const rows = self.liveQuery(store.rows.of, { person }, { first: ROWS_MAX });
			const groups = self.liveQuery(store.groups.of, { person }, { first: GROUPS_MAX });
			const labels = self.liveQuery(store.labels.of, { person }, { first: LABELS_MAX });
			const btwLinks = self.liveQuery(store.btwLinks.of, { person }, { first: BTW_MAX });
			return {
				rows: self.derive([rows], ([now]) => now.rows),
				groups: self.derive([groups], ([now]) => now.rows),
				labels: self.derive([labels], ([now]) => now.rows),
				btwLinks: self.derive([btwLinks], ([now]) => now.rows),
				set: (change, ctx) => store.set({ person, ...change }, ctx),
				setLabels: (change, ctx) => store.setLabels({ person, ...change }, ctx),
				setBtw: (change, ctx) => store.setBtw({ person, ...change }, ctx),
				saveGroup: (change, ctx) => store.saveGroup({ person, ...change }, ctx),
				dropGroup: ({ id }, ctx) => store.dropGroup({ person, id }, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({ person: principal.person }) : NOT_PERSON),
		},
	);
}

const NOT_PERSON = deny("ascend: only a person keeps an order over their sessions");

/** Forgets a session removed for good, for everyone. */
export const forgetSession: SessionRemovedStep = async (session, ctx) => {
	await (await ctx.get(TriageStore, {})).forget({ session }, ctx);
};
