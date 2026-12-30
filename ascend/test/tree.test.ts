import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Triage } from "../contract.ts";
import {
	filterAcpSessions,
	filterBulkEligibleSessions,
	filtersOn,
	formatTimeFilterChip,
	isAway,
	matchedSessionsOf,
	NO_FILTER,
	parseCustomDurationMs,
	sectionsOf,
	tabFrom,
	UNGROUPED_ID,
} from "../tree.ts";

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
	it("uses the Feed attention preset across views and preserves explicit multi-status matches", () => {
		const rows = [
			session("idle"),
			session("manual"),
			session("ready", { state: "ready" }),
			session("running", { state: "working" }),
			session("done", { state: "ready" }),
		];
		const triage = new Map([kept("manual", { unread: true }), kept("done", { settledAt: 50 })]);
		const matches = (statuses: readonly ("you" | "settled")[]) =>
			matchedSessionsOf({
				sessions: rows,
				filter: { ...NO_FILTER, statuses },
				triage,
				machineOf: () => undefined,
				now: 100,
			}).map((s) => s.id);
		assert.deepEqual(matches(["you"]), ["manual", "ready", "running"]);
		assert.deepEqual(matches(["you", "settled"]), ["manual", "ready", "running", "done"]);
	});
	it("keeps busy sessions and normal completions snoozed until an actionable request, failure or expiry", () => {
		const snooze = kept("a", { snoozedUntil: 200 })[1];
		for (const state of ["ready", "quiet", "working"] as const)
			assert.equal(isAway(session("a", { state, answeredAt: 150 }), snooze, 160), true);
		for (const state of ["waiting", "failed"] as const)
			assert.equal(isAway(session("a", { state }), snooze, 160), false);
		assert.equal(isAway(session("a"), snooze, 200), false);
	});
	it("puts a settled session away until it answers again, and never hides one that works or asks", () => {
		const settled = kept("a", { settledAt: 50 })[1];
		assert.ok(isAway(session("a"), settled, 100));
		assert.ok(!isAway(session("a", { answeredAt: 51 }), settled, 100));
		assert.ok(!isAway(session("a", { state: "waiting" }), settled, 100));
		const snoozed = kept("a", { snoozedUntil: 200 })[1];
		assert.ok(isAway(session("a"), snoozed, 199) && !isAway(session("a"), snoozed, 200));
		const rows = [session("a"), session("b")];
		assert.deepEqual(show(rows, [kept("a", { settledAt: 50 })]), [["", "b"]]);
		const filter = { ...NO_FILTER, statuses: ["settled" as const] };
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

	it("filters by multi-select project, group (incl. ungrouped), machine and state, and counts filters", () => {
		const rows = [
			session("a", { project: "p2" as Listed["project"] }),
			session("b", { state: "failed" }),
			session("c"),
		];
		const triage = [kept("c", { group: "g" })];
		const by = (filter: Partial<typeof NO_FILTER>) =>
			show(rows, triage, { filter: { ...NO_FILTER, ...filter }, machineOf: (id) => (id === "a" ? "m" : "n") });
		assert.deepEqual(by({ projects: ["p2"] }), [["", "a"]]);
		assert.deepEqual(by({ groups: ["g"] }), [["", "c"]]);
		assert.deepEqual(by({ groups: [UNGROUPED_ID] }), [
			["Needs you", "b"],
			["Recent", "a"],
		]);
		assert.deepEqual(by({ machines: ["n"] }), [
			["Needs you", "b"],
			["Recent", "c"],
		]);
		assert.deepEqual(by({ statuses: ["needs"] }), [["", "b"]]);
		assert.deepEqual(by({ statuses: ["working"] }), []);
		assert.deepEqual(by({ statuses: ["needs", "idle"] }), [["", "a b c"]]);
		assert.equal(filtersOn({ ...NO_FILTER, query: "x", groups: ["g"], machines: ["n"] }), 2);
	});

	it("has pinned ones first, then actively working parent threads, then groups in their order", () => {
		const rows = [
			session("a"),
			session("b"),
			session("c"),
			session("d"),
			session("e", { state: "working" }),
			session("p"),
			session("p-child", { state: "working" }),
		];
		const triage = [
			kept("a", { group: "g2" }),
			kept("b", { group: "g1" }),
			kept("d", { pinned: true }),
			kept("c", { group: "dropped" }),
			kept("p-child", { parent: "p" }),
		];
		const groups = [
			{ id: "g1", name: "One", color: "red" as const },
			{ id: "g2", name: "Two", color: "blue" as const },
		];
		assert.deepEqual(show(rows, triage, { groups, by: "group" }), [
			["Pinned", "d"],
			["Working", "e p>p-child"],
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

	it("filters folded ACP sessions by query, status, project, group, labels, pin, and settled state", () => {
		const acp = [
			{
				id: "acp-1",
				workspace: "proj-a",
				projectName: "Alpha",
				name: "Fix auth",
				harness: "antigravity",
				model: "gemini-4-neon",
				folder: "/work",
				updatedAt: 500,
				state: "working" as const,
			},
			{
				id: "acp-2",
				workspace: "proj-b",
				projectName: "Beta",
				name: "Audit CSS",
				harness: "mistral-vibe",
				model: "devstral-2",
				folder: "/app",
				updatedAt: 400,
				state: "waiting" as const,
			},
			{
				id: "acp-3",
				workspace: "proj-a",
				projectName: "Alpha",
				name: "Done cleanup",
				harness: "mistral-vibe",
				model: "devstral-2",
				folder: "/app",
				updatedAt: 100,
				state: "quiet" as const,
			},
		];
		const triage = new Map<string, Triage>([
			kept("acp-2", { pinned: true, group: "g1" }),
			kept("acp-3", { settledAt: 200, group: "g1" }),
		]);
		const labelsOf = new Map<string, readonly string[]>([
			["acp-1", ["backend"]],
			["acp-2", ["ui"]],
		]);
		// Without triage map (legacy callers)
		assert.equal(filterAcpSessions(acp, NO_FILTER).length, 3);
		assert.equal(filterAcpSessions(acp, { ...NO_FILTER, statuses: ["working"] }).length, 1);
		assert.equal(filterAcpSessions(acp, { ...NO_FILTER, statuses: ["needs"] }).length, 1);
		assert.equal(filterAcpSessions(acp, { ...NO_FILTER, statuses: ["working", "needs"] }).length, 2);
		assert.equal(filterAcpSessions(acp, { ...NO_FILTER, statuses: ["settled", "archived"] }).length, 0);
		assert.equal(filterAcpSessions(acp, { ...NO_FILTER, query: "mistral" })[0]?.name, "Audit CSS");
		assert.equal(filterAcpSessions(acp, { ...NO_FILTER, vmOnly: true }).length, 0);

		// With triage + labels: settled hidden by default, pinned sorted first
		const active = filterAcpSessions(acp, NO_FILTER, 1000, triage, labelsOf);
		assert.deepEqual(
			active.map((x) => x.id),
			["acp-2", "acp-1"],
		);
		// Settled filter reveals settled ACP session
		assert.deepEqual(
			filterAcpSessions(acp, { ...NO_FILTER, statuses: ["settled"] }, 1000, triage, labelsOf).map((x) => x.id),
			["acp-3"],
		);
		// Project, group, and label filters match ACP sessions
		assert.deepEqual(
			filterAcpSessions(acp, { ...NO_FILTER, projects: ["proj-a"] }, 1000, triage, labelsOf).map((x) => x.id),
			["acp-1"],
		);
		assert.deepEqual(
			filterAcpSessions(acp, { ...NO_FILTER, groups: ["g1"] }, 1000, triage, labelsOf).map((x) => x.id),
			["acp-2"],
		);
		assert.deepEqual(
			filterAcpSessions(acp, { ...NO_FILTER, labels: ["ui"] }, 1000, triage, labelsOf).map((x) => x.id),
			["acp-2"],
		);
		// Ungrouped filter matches ACP sessions with no group (UNGROUPED_ID)
		assert.deepEqual(
			filterAcpSessions(acp, { ...NO_FILTER, groups: [UNGROUPED_ID] }, 1000, triage, labelsOf).map((x) => x.id),
			["acp-1"],
		);
		// Search query reveals settled ACP sessions too (matching native sectionsOf behavior)
		assert.deepEqual(
			filterAcpSessions(acp, { ...NO_FILTER, query: "cleanup" }, 1000, triage, labelsOf).map((x) => x.id),
			["acp-3"],
		);
		// Machine filter keeps ACP sessions when "This device" is selected, hides them for remote-only filters
		assert.deepEqual(
			filterAcpSessions(acp, { ...NO_FILTER, machines: ["this-dev"] }, 1000, triage, labelsOf, "this-dev").map(
				(x) => x.id,
			),
			["acp-2", "acp-1"],
		);
		assert.equal(
			filterAcpSessions(acp, { ...NO_FILTER, machines: ["remote-vm"] }, 1000, triage, labelsOf, "this-dev").length,
			0,
		);
	});

	it("supports Last / Older than + custom duration parsing + working-session protection + labels", () => {
		assert.equal(parseCustomDurationMs("3"), 3 * 3_600_000);
		assert.equal(parseCustomDurationMs("30m"), 30 * 60_000);
		assert.equal(parseCustomDurationMs("2d"), 2 * 86_400_000);
		assert.equal(parseCustomDurationMs("bad"), null);
		assert.equal(formatTimeFilterChip("custom", "48", "older"), "older than 48h");
		assert.equal(formatTimeFilterChip("6h", "", "within"), "last 6h");

		const now = 10_000_000_000;
		const rows = [
			session("recent", { answeredAt: now - 30 * 60_000 }),
			session("stale", { answeredAt: now - 10 * 24 * 3_600_000 }),
			session("active-old", { state: "working", answeredAt: now - 10 * 24 * 3_600_000 }),
		];
		const labelsOf = new Map<string, readonly string[]>([
			["recent", ["urgent", "backend"]],
			["stale", ["cleanup"]],
		]);
		assert.deepEqual(
			show(rows, [], { now, labelsOf, filter: { ...NO_FILTER, timeWindow: "1h", timeDirection: "within" } }),
			[
				["Working", "active-old"],
				["Recent", "recent"],
			],
		);
		// Older than 24h must exclude actively working sessions!
		assert.deepEqual(
			show(rows, [], { now, labelsOf, filter: { ...NO_FILTER, timeWindow: "24h", timeDirection: "older" } }),
			[["", "stale"]],
		);
		// Custom hours ("48" -> older than 48h)
		assert.deepEqual(
			show(rows, [], {
				now,
				labelsOf,
				filter: { ...NO_FILTER, timeWindow: "custom", customHours: "48", timeDirection: "older" },
			}),
			[["", "stale"]],
		);
		assert.deepEqual(show(rows, [], { now, labelsOf, filter: { ...NO_FILTER, labels: ["backend"] } }), [
			["", "recent"],
		]);
		assert.equal(filtersOn({ ...NO_FILTER, timeWindow: "24h", labels: ["urgent"] }), 2);
	});

	it("excludes pinned, working, waiting, parents of working children, and already-settled from bulk actions", () => {
		const now = 1000;
		const rows = [
			session("ok"),
			session("pinned"),
			session("working", { state: "working" }),
			session("parent-of-worker"),
			session("child-worker", { state: "working" }),
			session("already-settled", { answeredAt: 50 }),
		];
		const triage = new Map<string, Triage>([
			kept("pinned", { pinned: true }),
			kept("child-worker", { parent: "parent-of-worker" }),
			kept("already-settled", { settledAt: 100 }),
		]);
		const settle = filterBulkEligibleSessions(rows, "settle", triage, now);
		assert.deepEqual(
			settle.eligible.map((s) => s.id),
			["ok"],
		);
		assert.equal(settle.skippedPinned, 1);
		assert.equal(settle.skippedWorking, 3);
		assert.equal(settle.skippedAlready, 1);

		const archive = filterBulkEligibleSessions(rows, "archive", triage, now);
		assert.deepEqual(
			archive.eligible.map((s) => s.id),
			["ok", "already-settled"],
		);

		// A filtered-out working child must still protect its parent from bulk actions,
		// and a non-matching parent shown for a matching child must not be included in matchedSessionsOf.
		const filteredCandidates = matchedSessionsOf({
			sessions: rows,
			triage,
			machineOf: () => undefined,
			filter: { ...NO_FILTER, statuses: ["idle"] },
			now,
		});
		assert.ok(filteredCandidates.some((s) => s.id === "parent-of-worker"));
		assert.ok(!filteredCandidates.some((s) => s.id === "child-worker"));
		const safeBulk = filterBulkEligibleSessions(filteredCandidates, "archive", triage, now, rows);
		assert.ok(!safeBulk.eligible.some((s) => s.id === "parent-of-worker"));

		// Non-matching parent with a matching child is NOT included in matchedSessionsOf:
		const parentChildRows = [
			session("unrelated-parent", { project: "p1" as Listed["project"] }),
			session("matching-child", { project: "p2" as Listed["project"] }),
		];
		const parentChildTriage = new Map<string, Triage>([kept("matching-child", { parent: "unrelated-parent" })]);
		const directMatches = matchedSessionsOf({
			sessions: parentChildRows,
			triage: parentChildTriage,
			machineOf: () => undefined,
			filter: { ...NO_FILTER, projects: ["p2"] },
			now,
		});
		assert.deepEqual(
			directMatches.map((s) => s.id),
			["matching-child"],
		);
	});

	it("elevates Needs you above Working and groups cleanly by project, environment, and date", () => {
		const DAY = 24 * 60 * 60 * 1000;
		const now = new Date(2026, 11, 30, 14, 0, 0).getTime();
		const rows = [
			session("wait-1", {
				state: "waiting",
				at: now - 1000,
				project: "p0" as Listed["project"],
				projectName: "No project",
			}),
			session("work-1", {
				state: "working",
				at: now - 2000,
				project: "p1" as Listed["project"],
				projectName: "Alpha",
			}),
			session("proj-a", { at: now - 3000, project: "p1" as Listed["project"], projectName: "Alpha" }),
			session("gen-1", { at: now - DAY - 3600_000, project: "p0" as Listed["project"], projectName: "No project" }),
			session("old-1", { at: now - 14 * DAY, project: "p2" as Listed["project"], projectName: "Beta" }),
		];
		assert.deepEqual(show(rows, [], { by: "project", now }), [
			["Needs you", "wait-1"],
			["Working", "work-1"],
			["Alpha", "proj-a"],
			["Beta", "old-1"],
			["No project", "gen-1"],
		]);
		assert.deepEqual(
			show(rows, [], {
				by: "environment",
				now,
				machineOf: (id) => (id === "proj-a" ? "vm-1" : "local"),
				machineLabelOf: (id) => (id === "vm-1" ? "box-dev" : "This device"),
			}),
			[
				["Needs you", "wait-1"],
				["Working", "work-1"],
				["box-dev", "proj-a"],
				["This device", "gen-1 old-1"],
			],
		);
		assert.deepEqual(show(rows, [], { by: "date", now }), [
			["Needs you", "wait-1"],
			["Working", "work-1"],
			["Today", "proj-a"],
			["Yesterday", "gen-1"],
			["Older", "old-1"],
		]);
	});
});

it("shares direct matches with sections without filtering twice or acting on parent context", () => {
	const sessions = [session("parent"), session("child")];
	let lookups = 0;
	const args = {
		sessions,
		triage: new Map([kept("child", { parent: "parent" })]),
		groups: [],
		machineOf: () => {
			lookups++;
			return "vm";
		},
		filter: { ...NO_FILTER, machines: ["vm"], query: " CHILD  shop " },
		now: 100,
		by: "none" as const,
	};
	const matches = matchedSessionsOf(args);
	const firstPass = lookups;
	const sections = sectionsOf(args, matches);
	assert.deepEqual(matches, [sessions[1]]);
	assert.equal(sections[0]?.nodes[0]?.session, sessions[0]);
	assert.deepEqual(sections[0]?.nodes[0]?.children, matches);
	assert.equal(lookups, firstPass);
});
