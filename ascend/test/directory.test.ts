import assert from "node:assert/strict";
import { it } from "node:test";
import { directoryRows } from "../directory.ts";

it("searches all loaded threads before limiting recent Pi and ACP matches", () => {
	const rows = Array.from({ length: 60 }, (_, i) => ({ name: i < 30 ? `Recent ${i}` : `Earlier ${i}` }));
	assert.deepEqual(directoryRows(rows, []), rows.slice(0, 4));
	assert.deepEqual(directoryRows(rows, ["earlier"]), rows.slice(30, 42));
	assert.deepEqual(
		directoryRows(rows, ["59", "vibe"], () => "Mistral Vibe"),
		rows.slice(-1),
	);
});
