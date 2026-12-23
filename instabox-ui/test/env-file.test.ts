import assert from "node:assert/strict";
import { it } from "node:test";
import { codeIn } from "../cli-login.server.ts";
import { labelsIn, readEnv, words } from "../env-file.ts";
import { instaboxRoute } from "../route.ts";

it("reads a .env file and names the lines that are none", () => {
	const { values, bad } = readEnv(
		"# a\nexport A=1\nB=\"two words\\nx\"\nC='raw \\n'\nD=x # note\nE=\nnonsense\nF=a=b\n",
	);
	assert.deepEqual(values, { A: "1", B: "two words\nx", C: "raw \\n", D: "x", E: "", F: "a=b" });
	assert.deepEqual(bad, [7]);
});

it("reads hosts and labels", () => {
	assert.deepEqual(words("a.com, b.com\na.com"), ["a.com", "b.com"]);
	assert.deepEqual(labelsIn("app=x team="), { app: "x", team: "" });
	assert.equal(labelsIn("app"), undefined);
});

it("finds the page and code once both were printed", () => {
	assert.equal(codeIn("To sign in, open https://auth.instabox.sh/device"), undefined);
	assert.deepEqual(codeIn("open https://auth.instabox.sh/device\nand enter the code: KQ7X-22AB\n"), {
		url: "https://auth.instabox.sh/device",
		code: "KQ7X-22AB",
	});
});

it("keeps an address through the route", () => {
	for (const pieces of [["machines"], ["machines", "m_1"], ["machines", "m_1", "run"], ["workspace", "access"]]) {
		const found = instaboxRoute.parse(pieces);
		assert.ok(found !== undefined);
		assert.deepEqual(instaboxRoute.format(found.value), pieces);
	}
	assert.equal(instaboxRoute.parse(["ports", "m_1"]), undefined);
	assert.equal(instaboxRoute.parse(["workspace", "keys"]), undefined);
	assert.equal(instaboxRoute.parse(["workspace", "x"]), undefined);
});
