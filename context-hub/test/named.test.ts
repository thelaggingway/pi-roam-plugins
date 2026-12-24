import assert from "node:assert/strict";
import { it } from "node:test";
import { namedReferences } from "../../shared/named-references.ts";

it("matches across the directory before truncating and produces single-token references", () => {
	const rows = Array.from({ length: 110 }, (_, i) => ({ name: `Deploy #${i}`, id: String(i) }));
	assert.equal(namedReferences("session", "Sessions", rows, "deploy-109")[0].text, "@session:deploy-109");
	assert.equal(
		namedReferences("acp", "ACP sessions", [{ name: "  Démo / 東京\n ! ", id: "abc" }], "")[0].text,
		"@acp:démo-東京",
	);
});
it("disambiguates matching visible names even when native chips replace a row", () => {
	const rows = [
		{ name: "Foo Bar", id: "abc123456" },
		{ name: "Foo-bar", id: "xyz123456" },
		{ name: " ", id: "0" },
	];
	const items = namedReferences("session", "Sessions", rows, "");
	assert.equal(items.length, 2);
	assert.notEqual(items[0].text, items[1].text);
	assert.equal(
		namedReferences("session", "Sessions", [{ ...rows[0], omit: true }, rows[1]], "foo")[0].text,
		items[1].text,
	);
});
