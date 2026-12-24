import assert from "node:assert/strict";
import { it } from "node:test";
import { machineReferences } from "../references.ts";

it("filters by local machine name before the cap and excludes hidden records", () => {
	const rows = Array.from({ length: 101 }, (_, i) => ({ name: `Build Box ${i}`, thing: String(i), hidden: i === 99 }));
	assert.equal(machineReferences(rows, "instabox").length, 80);
	assert.equal(machineReferences(rows, "build-box-100")[0].text, "@instabox:build-box-100");
	assert.equal(machineReferences(rows, "build-box-99").length, 0);
});
it("disambiguates normalized names, preserving identity when the search changes", () => {
	const rows = [
		{ name: "Box A", thing: "one" },
		{ name: "Box-A", thing: "two" },
		{ name: "!!!", thing: "three" },
	];
	const refs = machineReferences(rows, "");
	assert.equal(new Set(refs.map((item) => item.text)).size, 3);
	assert.equal(machineReferences(rows, "Box A")[0].text, "@instabox:box-a~one");
});
