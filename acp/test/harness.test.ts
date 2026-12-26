import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildHarnessEnv } from "../acp/harness.ts";

test("isolated ACP profiles can use global Node and gh before host mise shims", (t) => {
	const home = mkdtempSync(path.join(tmpdir(), "acp-mise-"));
	const previous = process.env;
	const previousHome = process.env.HOME;
	process.env.HOME = home;
	t.after(() => {
		process.env = previous;
		if (previousHome === undefined) delete process.env.HOME;
		else process.env.HOME = previousHome;
		rmSync(home, { recursive: true, force: true });
	});
	const mise = path.join(home, ".local/share/mise");
	const shims = path.join(mise, "shims");
	const profileDir = path.join(home, "profile");
	process.env = { HOME: home, PATH: `/first:${shims}:/last`, GH_TOKEN: "fake", PIROAM_API_KEY: "fake" };
	const build = () => buildHarnessEnv({ harness: "antigravity", profileDir });
	assert.equal(build().PATH, process.env.PATH);
	const node = path.join(mise, "installs/node/global/bin");
	const gh = path.join(mise, "installs/gh/global/.mise-bins");
	for (const [bin, tool] of [
		[node, "node"],
		[gh, "gh"],
	] as const) {
		mkdirSync(bin, { recursive: true });
		writeFileSync(path.join(bin, tool), "");
	}
	const env = build();
	assert.equal(env.PATH, `/first:${node}:${gh}:${shims}:/last`);
	assert.equal(env.HOME, profileDir);
	assert.equal(env.XDG_CONFIG_HOME, path.join(profileDir, ".config"));
	assert.equal(env.GH_TOKEN, undefined);
	assert.equal(env.PIROAM_API_KEY, undefined);
	process.env.PATH = "/usr/bin";
	assert.equal(build().PATH, process.env.PATH);
});
