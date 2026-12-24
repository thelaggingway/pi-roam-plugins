import assert from "node:assert/strict";
import { it } from "node:test";
import { catalog, ranked, remember } from "../catalog.ts";
import type { ContextProvider } from "../contract.web.ts";

const p: ContextProvider = {
	id: "a.things",
	title: "Things",
	category: "context",
	description: "local",
	source: () => null,
	surfaces: ["session"],
};
it("rejects collisions, foreign namespaces and implicit external search", () => {
	const errors: string[] = [];
	assert.deepEqual(
		catalog(
			[
				{
					plugin: "suite/a",
					value: [p, p, { ...p, id: "b.stuff" }, { ...p, id: "a.remote", explicit: true, inline: true }],
				},
			],
			(_, id) => errors.push(id),
		),
		[p],
	);
	assert.deepEqual(errors, ["a.things", "b.stuff", "a.remote"]);
});
it("limits and deduplicates hits; stale or removed providers cannot be resurrected by recents", () => {
	const items = ["beta", "alpha", "beta"].map((id) => ({ id, label: id, text: id }));
	const reports = new Map([[p.id, { items }]]);
	const hits = ranked([p], reports, "");
	assert.equal(hits.length, 2);
	const pins = [hits[1].key];
	assert.equal(ranked([p], reports, "", pins)[0].item.id, "beta");
	assert.deepEqual(ranked([], reports, "", pins), []);
	assert.equal(ranked([p], reports, "alpa")[0].item.id, "alpha");
	assert.deepEqual(remember(["a", "b", "c"], "b", 2), ["b", "a"]);
	assert.equal(
		ranked(
			[p],
			new Map([[p.id, { items: Array.from({ length: 90 }, (_, i) => ({ id: String(i), label: "a", text: "a" })) }]]),
			"",
		).length,
		80,
	);
});
it("ranks a dynamic slug equally to a display label while preserving the inserted namespace", () => {
	const item = { id: "vendor-site", label: "Vendor Docs", alias: "vendor-site", text: "@executor:vendor-site" };
	const results = new Map([[p.id, { items: [item] }]]);
	assert.equal(ranked([p], results, "vendor-site")[0].score, 100);
	assert.equal(ranked([p], results, "Vendor Docs")[0].item.text, item.text);
});
