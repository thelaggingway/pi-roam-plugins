// The machine table's filters, order and groups.
import assert from "node:assert/strict";
import { it } from "node:test";
import { groupings, viewOf } from "../fleet-view.ts";
import { machineOf } from "../shapes.ts";

const make = (id: string, state: string, labels: Record<string, string> = {}, more: object = {}) =>
	machineOf(
		{ id, name: id, state, template: { id: "universal" }, metadata: labels, autoSuspendAfterSeconds: 900, ...more },
		0,
		undefined,
	);
const machines = [
	make("web", "stopped", { app: "shop" }),
	make("api", "running", { app: "shop" }),
	make("ci", "error", {}, { lastError: { code: "no_capacity", message: "No room." } }),
];
const base = { query: "", state: "all", sort: "state", group: "none" } as const;
const names = (view: Parameters<typeof viewOf>[1]) =>
	viewOf(machines, view, new Map([["web", 5]])).map(({ label, machines: rows }) => [
		label,
		...rows.map(({ name }) => name),
	]);

it("filters by words and state, problems too", () => {
	assert.deepEqual(names(base), [["", "ci", "api", "web"]]);
	assert.deepEqual(names({ ...base, query: "SHOP running" }), [["", "api"]]);
	assert.deepEqual(names({ ...base, state: "problems" }), [["", "ci"]]);
	assert.deepEqual(names({ ...base, sort: "cost" }), [["", "web", "api", "ci"]]);
});

it("groups by a label two machines share, the ones without it last", () => {
	assert.deepEqual(groupings(machines), ["none", "state", "template", "label:app"]);
	assert.deepEqual(names({ ...base, group: "label:app" }), [
		["shop", "api", "web"],
		["No app", "ci"],
	]);
});

it("reads a broken answer without throwing", () => {
	const odd = machineOf({ id: 4, spec: "x", metadata: [1], state: null }, 0, undefined);
	assert.equal(odd.vcpus, 0);
	assert.equal(odd.lifecycle, "stopped");
});
