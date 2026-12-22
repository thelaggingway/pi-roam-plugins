import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Triage } from "../contract.ts";
import { filterAcpSessions, filtersOn, isAway, NO_FILTER, sectionsOf, tabFrom } from "../tree.ts";

type Listed = Parameters<typeof isAway>[0];
const session = (id: string, more: Partial<Listed> = {}): Listed => ({
	id: id as Listed["id"],
	name: id,
	project: "p1" as Listed["project"],
	projectName: "shop",
	state: "quiet",
	answeredAt: 10,
	...more,
});
const kept = (id: string, more: Partial<Triage>): [string, Triage] => [
	id,
	{
		session: id as Triage["session"],
		pinned: false,
		unread: false,
		settledAt: 0,
		snoozedUntil: 0,
		group: "",
		parent: "",
		tab: 0,
		...more,
	},
];

const show = (
	sessions: readonly Listed[],
	triage: readonly [string, Triage][] = [],
	more: Partial<Parameters<typeof sectionsOf<Listed>>[0]> = {},
) =>
	sectionsOf({
		sessions,
		triage: new Map(triage),
		groups: [],
		machineOf: () => undefined,
		filter: NO_FILTER,
		by: "none",
		now: 100,
		...more,
	}).map(({ title, nodes }) => [
		title,
		nodes.map((node) => [node.session.id, ...node.children.map(({ id }) => id)].join(">")).join(" "),
	]);

describe("the sidebar's list", () => {
	it("puts a settled session away until it answers again, and never hides one that works or asks", () => {
		const settled = kept("a", { settledAt: 50 })[1];
		assert.ok(isAway(session("a"), settled, 100));
		assert.ok(!isAway(session("a", { answeredAt: 51 }), settled, 100));
		assert.ok(!isAway(session("a", { state: "waiting" }), settled, 100));
		const snoozed = kept("a", { snoozedUntil: 200 })[1];
		assert.ok(isAway(session("a"), snoozed, 199) && !isAway(session("a"), snoozed, 200));
		const rows = [session("a"), session("b")];
		assert.deepEqual(show(rows, [kept("a", { settledAt: 50 })]), [["", "b"]]);
		const filter = { ...NO_FILTER, status: "settled" as const };
		assert.deepEqual(show(rows, [kept("a", { settledAt: 50 })], { filter }), [["", "a"]]);
		assert.deepEqual(show(rows, [kept("a", { settledAt: 50 })], { filter: { ...NO_FILTER, query: "a" } }), [
			["", "a"],
		]);
	});

	it("nests under a listed parent, keeps the parent over a child that fits, and loses no orphan", () => {
		const rows = [session("a"), session("b"), session("c")];
		const triage = [kept("b", { parent: "a" }), kept("c", { parent: "gone" })];
		assert.deepEqual(show(rows, triage), [["", "a>b c"]]);
		assert.deepEqual(show(rows, triage, { filter: { ...NO_FILTER, query: "b" } }), [["", "a>b"]]);
	});

	it("filters by project, group, machine and state, and counts the filters", () => {
		const rows = [
			session("a", { project: "p2" as Listed["project"] }),
			session("b", { state: "failed" }),
			session("c"),
		];
		const triage = [kept("c", { group: "g" })];
		const by = (filter: Partial<typeof NO_FILTER>) =>
			show(rows, triage, { filter: { ...NO_FILTER, ...filter }, machineOf: (id) => (id === "a" ? "m" : "n") });
		assert.deepEqual(by({ project: "p2" }), [["", "a"]]);
		assert.deepEqual(by({ group: "g" }), [["", "c"]]);
		assert.deepEqual(by({ machine: "n" }), [["", "b c"]]);
		assert.deepEqual(by({ status: "needs" }), [["", "b"]]);
		assert.deepEqual(by({ status: "working" }), []);
		assert.equal(filtersOn({ ...NO_FILTER, query: "x", group: "g", machine: "n" }), 2);
	});

	it("has pinned ones first, then the groups in their order, the ones in none last", () => {
		const rows = [session("a"), session("b"), session("c"), session("d")];
		const triage = [
			kept("a", { group: "g2" }),
			kept("b", { group: "g1" }),
			kept("d", { pinned: true }),
			kept("c", { group: "dropped" }),
		];
		const groups = [
			{ id: "g1", name: "One", color: "red" as const },
			{ id: "g2", name: "Two", color: "blue" as const },
		];
		assert.deepEqual(show(rows, triage, { groups, by: "group" }), [
			["Pinned", "d"],
			["One", "b"],
			["Two", "a"],
			["No group", "c"],
		]);
	});

	it("goes round the tabs", () => {
		assert.equal(tabFrom(["a", "b"], "b", 1), "a");
		assert.equal(tabFrom(["a", "b"], "a", -1), "b");
		assert.equal(tabFrom(["a", "b"], "elsewhere", 1), "a");
		assert.equal(tabFrom([], undefined, 1), undefined);
	});

	it("filters VM-only sessions using registered Fleet machine ids", () => {
		const rows = [session("a"), session("b")];
		const vmOnly = { ...NO_FILTER, vmOnly: true };
		assert.equal(filtersOn(vmOnly), 1);
		assert.deepEqual(
			show(rows, [], {
				filter: vmOnly,
				machineOf: (id) => (id === "a" ? "vm-1" : "local"),
				vmMachines: new Set(["vm-1"]),
			}),
			[["", "a"]],
		);
	});

	it("filters folded ACP sessions by query and status", () => {
		const acp = [
			{
				name: "Fix auth",
				harness: "antigravity",
				model: "gemini-4-neon",
				folder: "/work",
				state: "working" as const,
			},
			{ name: "Audit CSS", harness: "mistral-vibe", model: "devstral-2", folder: "/app", state: "waiting" as const },
		];
		assert.equal(filterAcpSessions(acp, NO_FILTER).length, 2);
		assert.equal(filterAcpSessions(acp, { ...NO_FILTER, status: "working" }).length, 1);
		assert.equal(filterAcpSessions(acp, { ...NO_FILTER, status: "needs" }).length, 1);
		assert.equal(filterAcpSessions(acp, { ...NO_FILTER, query: "mistral" })[0]?.name, "Audit CSS");
		assert.equal(filterAcpSessions(acp, { ...NO_FILTER, vmOnly: true }).length, 0);
	});

	it("filters sessions by time window and manual labels", () => {
		const now = 10_000_000_000;
		const rows = [
			session("recent", { answeredAt: now - 30 * 60_000 }),
			session("old", { answeredAt: now - 10 * 24 * 3_600_000 }),
		];
		const labelsOf = new Map<string, readonly string[]>([
			["recent", ["urgent", "backend"]],
			["old", ["archive-candidate"]],
		]);
		assert.deepEqual(show(rows, [], { now, labelsOf, filter: { ...NO_FILTER, window: "1h" } }), [["", "recent"]]);
		assert.deepEqual(show(rows, [], { now, labelsOf, filter: { ...NO_FILTER, label: "backend" } }), [["", "recent"]]);
		assert.deepEqual(show(rows, [], { now, labelsOf, filter: { ...NO_FILTER, query: "urgent" } }), [["", "recent"]]);
		assert.equal(filtersOn({ ...NO_FILTER, window: "24h", label: "urgent" }), 2);
	});
});
