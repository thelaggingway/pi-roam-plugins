import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildAcpSpawnSpec, buildHarnessEnv, buildLoginSpec } from "../acp/harness.ts";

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
	mkdirSync(path.join(home, ".executor"));
	process.env.EXECUTOR_KEY_STORAGE = "file";
	process.env.EXECUTOR_API_KEY = "synthetic";
	process.env.INSTABOX_API_KEY = "synthetic";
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
	assert.equal(env.EXECUTOR_NO_UPDATE_CHECK, "1");
	assert.equal(env.EXECUTOR_KEY_STORAGE, undefined);
	assert.equal(env.EXECUTOR_API_KEY, undefined);
	assert.equal(env.INSTABOX_API_KEY, undefined);
	assert.equal(env.PIROAM_API_KEY, undefined);
	process.env.PATH = "/usr/bin";
	assert.equal(build().PATH, process.env.PATH);
});

test("local CLI roots do not import host tokens or change login, Vibe or Antigravity identity", (t) => {
	const home = mkdtempSync(path.join(tmpdir(), "local-env-"));
	const old = process.env;
	const before = process.env.HOME;
	t.after(() => {
		process.env = old;
		if (before) process.env.HOME = before;
		else delete process.env.HOME;
		rmSync(home, { recursive: true, force: true });
	});
	process.env.HOME = home;
	process.env = {
		HOME: home,
		PATH: "/bin:.:relative",
		XDG_CONFIG_HOME: `${home}/settings`,
		PIROAM_API_KEY: "canary",
		GH_TOKEN: "canary",
		EXECUTOR_API_KEY: "canary",
		MISTRAL_API_KEY: "canary",
		NODE_OPTIONS: "canary",
		GEMINI_HOME: "canary",
		VIBE_HOME: "canary",
	};
	const profileDir = path.join(home, "own-profile");
	for (const harness of ["mistral-vibe", "antigravity"] as const) {
		const options = { harness, binaryPath: "", profileDir, trustedLocal: true };
		const spec = buildAcpSpawnSpec(options);
		assert.equal(spec.env.HOME, home);
		assert.equal(spec.env.XDG_CONFIG_HOME, process.env.XDG_CONFIG_HOME);
		assert.equal(spec.env.PATH, "/bin");
		assert.ok(!JSON.stringify(spec).includes("canary"));
		assert.equal(spec.env[harness === "antigravity" ? "GEMINI_HOME" : "VIBE_HOME"], profileDir);
		if (harness === "antigravity")
			assert.deepEqual(spec.args, [
				"acp",
				"--gemini-dir",
				path.join(profileDir, ".gemini"),
				"--app-data-dir",
				"antigravity-cli",
			]);
		assert.equal(buildLoginSpec(options)?.env.HOME, profileDir);
	}
	assert.throws(() => buildHarnessEnv({ harness: "custom", trustedLocal: true, profileDir }));
});
