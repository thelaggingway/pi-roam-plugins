import assert from "node:assert/strict";
import { test } from "node:test";
import { category, defaults } from "../smart-config.ts";
import { validSmart } from "../smart-policy.ts";

test("upgrade only stock rules; keep opt-outs, edited descriptions and explicit thresholds", () => {
	const old = { ...defaults, labels: true, threshold: 0.85, rules: defaults.rules.slice(0, 27) };
	const upgraded = validSmart(JSON.stringify(old))!;
	assert.equal(upgraded.threshold, 0.65);
	assert.equal(upgraded.rules.length, 37);
	assert.equal(upgraded.labels, true);
	assert.equal(category("Executor"), "Project / Product");
	assert.equal(category("UX"), "Domain");
	assert.deepEqual(validSmart(JSON.stringify(upgraded)), upgraded);
	assert.equal(validSmart(JSON.stringify({ ...old, threshold: 0.92 }))?.threshold, 0.92);
	for (const edit of [{ enabled: false }, { description: "About tests" }]) {
		const custom = { ...old, rules: old.rules.map((r, i) => (i ? r : { ...r, ...edit })) };
		assert.deepEqual(validSmart(JSON.stringify(custom)), custom);
	}
});
