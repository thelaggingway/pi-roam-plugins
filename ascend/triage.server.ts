import { json } from "@earendil-works/pi-roam/v1";
import { callerKey, OwnerAccess, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { createHistory } from "./history.server.ts";
import { provision } from "./provision.server.ts";
import { defaults } from "./smart-config.ts";
import { classifyChanges, manualChanges, validSmart } from "./smart-policy.ts";
// What people keep about their sessions, in two tables: a row per person and session, a row per person and group. A row
// that says nothing any more is deleted, and a session removed for good takes its rows with it.

import {
	allow,
	and,
	arr,
	bool,
	constant,
	deny,
	eq,
	type FacetHost,
	int,
	invalid,
	method,
	obj,
	opt,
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
const Settings = ascendPlugin.table("smart-settings", {
	version: 1,
	columns: { person: PersonId, json: str() },
	key: ["person"],
});
const SmartRows = ascendPlugin.table("smart-rows", {
	version: 1,
	columns: {
		person: PersonId,
		session: SessionId,
		last: int(),
		turns: int(),
		automatic: json(arr(str()), { version: 1 }),
		blocked: json(arr(str()), { version: 1 }),
	},
	key: ["person", "session"],
});
const fresh = { last: -1, turns: 0, automatic: [] as string[], blocked: [] as string[] };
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

export const TriageStore = ascendPlugin.local("triage-store", {
	version: 1,
	params: {},
	members: {
		settings: queries(obj({ json: str() }), { all: obj({}), of: obj({ person: PersonId }) }),
		saveSmart: method(obj({ person: PersonId, json: str() })),
		smartState: method(
			obj({ person: PersonId, session: SessionId, entry: opt(int()) }),
			obj({ json: str(), due: bool(), last: int() }),
		),
		inspectSmart: method(
			obj({ person: PersonId, session: SessionId }),
			obj({ json: str(), labels: arr(str()), automatic: arr(str()), blocked: arr(str()), last: int() }),
		),
		applySmart: method(
			obj({
				person: PersonId,
				session: SessionId,
				entry: int(),
				nextLast: opt(int()),
				json: str(),
				manualPreview: opt(bool()),
				suggested: LABELS_CHANGE.labels,
			}),
		),
		rows: queries(Triage, { of: obj({ person: PersonId }) }),
		groups: queries(SessionGroup, { of: obj({ person: PersonId }) }),
		labels: queries(SessionLabel, { of: obj({ person: PersonId }) }),
		btwLinks: queries(BtwLink, { of: obj({ person: PersonId }) }),
		set: method(obj({ person: PersonId, expectedSnooze: opt(int()), ...TRIAGE_CHANGE })),
		hasSideChat: method(obj({ person: PersonId, sessions: arr(SessionId, { max: 2 }) }), bool()),
		snapshot: method(
			obj({ person: PersonId, groupsOnly: opt(bool()) }),
			obj({
				rows: arr(Triage),
				groups: arr(SessionGroup),
				labels: arr(SessionLabel),
				btwLinks: arr(BtwLink),
			}),
		),
		editLabels: method(
			obj({ person: PersonId, session: SessionId, add: LABELS_CHANGE.labels, remove: LABELS_CHANGE.labels }),
		),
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

function cleanLabels(labels: readonly string[]): string[] {
	const unique = new Map<string, string>();
	for (const raw of labels) {
		const label = raw.trim().replace(/^#+/, "").slice(0, 32);
		if (label && !unique.has(label.toLowerCase())) unique.set(label.toLowerCase(), label);
	}
	return [...unique.values()];
}

export function serveTriage(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TriageStore, (_params, self) => {
		const settings = self.table(Settings);
		const smart = self.table(SmartRows);
		const rows = self.table(Rows);
		const groups = self.table(Groups);
		const labelsTable = self.table(SessionLabels);
		const btwTable = self.table(BtwLinks);
		return {
			settings: self.queries(
				settings,
				{ reads: ["json"], map: ({ json }) => ({ json }) },
				{
					all: (_args: Record<string, never>) => query(Settings).orderBy((r) => r.person, "asc"),
					of: ({ person }: { person: PersonId }) => query(Settings).where((r) => eq(r.person, person)),
				},
			),
			saveSmart: ({ person, json }, ctx) =>
				self.tx(async (tx) => {
					tx.put(settings, { person, json });
					return null;
				}, ctx),
			smartState: ({ person, session, entry }, ctx) =>
				self.tx(async (tx) => {
					const json = (await tx.get(settings, { person }))?.json ?? "";
					const cfg = validSmart(json);
					const prev = (await tx.get(smart, { person, session })) ?? fresh;
					if (entry === undefined || entry <= prev.last || !(cfg?.titles || cfg?.labels))
						return { json, due: false, last: prev.last };
					tx.put(smart, { ...prev, person, session, last: entry, turns: prev.turns + 1 });
					return { json, due: prev.turns % 5 === 0, last: entry };
				}, ctx),
			inspectSmart: ({ person, session }, ctx) =>
				self.tx(async (tx) => {
					const json = (await tx.get(settings, { person }))?.json ?? "";
					const { automatic, blocked, last } = (await tx.get(smart, { person, session })) ?? fresh;
					const labels: string[] = [];
					for await (const row of tx.rows(
						labelsTable,
						query(SessionLabels).where((r) => and(eq(r.person, person), eq(r.session, session))),
					))
						labels.push(row.label);
					return { json, labels: labels.sort(), automatic, blocked, last };
				}, ctx),
			applySmart: ({ person, session, entry, nextLast, json, suggested, manualPreview }, ctx) =>
				self.tx(async (tx) => {
					const prev = (await tx.get(smart, { person, session })) ?? { person, session, ...fresh };
					if (prev.last !== entry || ((await tx.get(settings, { person }))?.json ?? "") !== json)
						throw invalid("args", "Settings changed; preview again.");
					const cfg = validSmart(json) ?? defaults;
					if (!cfg.labels && !manualPreview) return null;
					const current: string[] = [];
					for await (const row of tx.rows(
						labelsTable,
						query(SessionLabels).where((r) => and(eq(r.person, person), eq(r.session, session))),
					))
						current.push(row.label);
					const allowed = new Set(cfg.rules.filter((r) => r.enabled).map((r) => r.name));
					const next = classifyChanges(
						current,
						prev.automatic,
						prev.blocked,
						cleanLabels(suggested)
							.filter((l) => allowed.has(l))
							.slice(0, cfg.limit),
					);
					for (const label of current)
						if (!next.labels.includes(label)) tx.delete(labelsTable, { person, session, label });
					for (const label of next.labels)
						if (!current.includes(label)) tx.put(labelsTable, { person, session, label });
					tx.put(smart, {
						...prev,
						...(nextLast !== undefined ? { last: Math.max(prev.last, nextLast) } : {}),
						automatic: next.automatic,
					});
					return null;
				}, ctx),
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
			set: ({ person, session, settled, tab, expectedSnooze, ...change }, ctx) =>
				self.tx(async (tx) => {
					const old = await tx.get(rows, { person, session });
					if (expectedSnooze !== undefined && old?.snoozedUntil !== expectedSnooze) return null;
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
						...(settled === undefined
							? {}
							: settled
								? { settledAt: Date.now(), pinned: false }
								: { settledAt: 0 }),
						...(tab === undefined
							? {}
							: { tab: tab ? old?.tab || Math.max(0, ...mine.map((row) => row.tab)) + 1 : 0 }),
					};
					if (says(next)) tx.put(rows, { ...next, person });
					else if (old !== undefined) tx.delete(rows, { person, session });
					return null;
				}, ctx),
			hasSideChat: ({ person, sessions }, ctx) =>
				self.tx(async (tx) => {
					for (const id of sessions)
						for await (const _ of tx.rows(
							btwTable,
							query(BtwLinks).where((row) => and(eq(row.btw, id), eq(row.person, person))),
						))
							return true;
					return false;
				}, ctx),
			snapshot: ({ person, groupsOnly }, ctx) =>
				self.tx(async (tx) => {
					const kept: Triage[] = [],
						groupsOf: SessionGroup[] = [],
						labels: SessionLabel[] = [],
						btwLinks: BtwLink[] = [];
					for await (const { id, name, color } of tx.rows(
						groups,
						query(Groups).where((r) => eq(r.person, person)),
					))
						groupsOf.push({ id, name, color: COLORS.find((one) => one === color) ?? "gray" });
					if (groupsOnly) return { rows: kept, groups: groupsOf, labels, btwLinks };
					for await (const { person: _person, ...row } of tx.rows(
						rows,
						query(Rows).where((r) => eq(r.person, person)),
					))
						kept.push(row);
					for await (const { session, label } of tx.rows(
						labelsTable,
						query(SessionLabels).where((r) => eq(r.person, person)),
					))
						labels.push({ session, label });
					for await (const { parent, btw } of tx.rows(
						btwTable,
						query(BtwLinks).where((r) => eq(r.person, person)),
					))
						btwLinks.push({ parent, btw });
					return { rows: kept, groups: groupsOf, labels, btwLinks };
				}, ctx),
			editLabels: ({ person, session, add, remove }, ctx) =>
				self.tx(async (tx) => {
					const current: string[] = [];
					for await (const row of tx.rows(
						labelsTable,
						query(SessionLabels).where((r) => and(eq(r.person, person), eq(r.session, session))),
					))
						current.push(row.label);
					const drop = new Set(cleanLabels(remove).map((label) => label.toLowerCase()));
					const next = cleanLabels([...current, ...add]).filter((label) => !drop.has(label.toLowerCase()));
					const prev = (await tx.get(smart, { person, session })) ?? fresh;
					tx.put(smart, {
						...prev,
						person,
						session,
						...manualChanges([...current, ...remove], next, prev.automatic, prev.blocked),
					});
					if (next.length > 20) throw invalid("args", "ascend: at most 20 labels");
					for (const label of current)
						if (!next.includes(label)) tx.delete(labelsTable, { person, session, label });
					for (const label of next) if (!current.includes(label)) tx.put(labelsTable, { person, session, label });
					return null;
				}, ctx),
			setLabels: ({ person, session, labels }, ctx) =>
				self.tx(async (tx) => {
					const clean = cleanLabels(labels);
					const current: string[] = [];
					for await (const row of tx.rows(
						labelsTable,
						query(SessionLabels).where((r) => and(eq(r.person, person), eq(r.session, session))),
					))
						current.push(row.label);
					const prev = (await tx.get(smart, { person, session })) ?? fresh;
					tx.put(smart, {
						...prev,
						person,
						session,
						...manualChanges(current, clean, prev.automatic, prev.blocked),
					});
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
					tx.deleteWhere(smart, (row) => eq(row.session, session));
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
			const runtime = self.registry(ServerRuntime);
			const config = self.liveQuery(store.settings.of, { person }, { first: 1 });
			const access = self.get(OwnerAccess, { callerKey: callerKey(_principal) });
			const rows = self.liveQuery(store.rows.of, { person }, { first: ROWS_MAX });
			const groups = self.liveQuery(store.groups.of, { person }, { first: GROUPS_MAX });
			const labels = self.liveQuery(store.labels.of, { person }, { first: LABELS_MAX });
			const btwLinks = self.liveQuery(store.btwLinks.of, { person }, { first: BTW_MAX });
			return {
				smart: self.derive([config], ([now]) => {
					const cfg = validSmart(now.rows[0]?.json ?? "");
					return cfg ? JSON.stringify(cfg) : "";
				}),
				smartOwner: self.derive([access.owner], ([owner]) => owner === true),
				...createHistory(runtime.value, person),
				saveSmart: async ({ json, provision: setup }, ctx) => {
					const cfg = validSmart(json);
					if (!cfg || access.owner.value !== true) throw invalid("args", "Invalid automation settings");
					if (setup && !cfg.engine && (cfg.acp || cfg.titles || cfg.labels)) {
						const engine = await runtime.value.host.root(
							(root) => provision(runtime.value, person, root, undefined, cfg),
							ctx,
						);
						return store.saveSmart({ person, json: JSON.stringify({ ...cfg, engine }) }, ctx);
					}
					return store.saveSmart({ person, json }, ctx);
				},
				rows: self.derive([rows], ([now]) => now.rows),
				groups: self.derive([groups], ([now]) => now.rows),
				labels: self.derive([labels], ([now]) => now.rows),
				btwLinks: self.derive([btwLinks], ([now]) => now.rows),
				set: (change, ctx) => store.set({ person, ...change }, ctx),
				wake: ({ session, until }, ctx) =>
					store.set({ person, session, expectedSnooze: until, snoozedUntil: 0, settled: false }, ctx),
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
