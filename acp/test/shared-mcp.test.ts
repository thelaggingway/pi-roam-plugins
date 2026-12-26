import assert from "node:assert/strict";
import fs from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { listSharedMcpNames, resolveSharedMcp, reviewSharedMcp } from "../shared-mcp.server.ts";

const gate = { enabled: true, trustedLocal: true, machineFile: true };
const access = { ...gate, names: ["docs"] };
const docs = { command: "/usr/bin/mcp-docs", args: ["--stdio"] };

// Real disposable config reads; simulate only the root-managed binary and trusted parent permissions.
function fixture(t: TestContext) {
	const home = fs.mkdtempSync(join(process.cwd(), ".shared-mcp-test-"));
	const old = process.env.HOME;
	t.after(() => {
		if (old === undefined) delete process.env.HOME;
		else process.env.HOME = old;
		fs.rmSync(home, { recursive: true, force: true });
	});
	process.env.HOME = home;
	assert.equal(homedir(), home);
	const path = join(home, ".config/pi/mcp.json");
	fs.mkdirSync(join(home, ".config/pi"), { recursive: true });
	const stat = fs.lstatSync;
	t.mock.method(fs, "lstatSync", (file: string, opts: { bigint: true }) => {
		if (file === docs.command) return stat("/usr/bin/env", opts);
		if (home.startsWith(`${file}/`)) return stat("/usr", opts);
		return stat(file, opts);
	});
	return {
		home,
		path,
		write: (mcpServers: unknown) => fs.writeFileSync(path, JSON.stringify({ mcpServers }), { mode: 0o600 }),
	};
}

it("requires separate machine opt-in, trusted mode, nonempty selection and current access", (t) => {
	const f = fixture(t);
	f.write({ docs });
	const reads = t.mock.method(fs, "openSync");
	for (const override of [{ trustedLocal: false }, { enabled: false }, { machineFile: false }]) {
		assert.deepEqual(listSharedMcpNames({ ...gate, ...override }), []);
		assert.throws(() => reviewSharedMcp({ ...access, ...override }), /unavailable/);
	}
	assert.equal(reads.mock.callCount(), 0);
	for (const names of [[], ["docs", "docs"], ["docs", "absent"]])
		assert.throws(() => reviewSharedMcp({ ...access, names }));
	assert.deepEqual(listSharedMcpNames(gate), ["docs"]);
	const { digest, servers } = reviewSharedMcp(access);
	assert.deepEqual(servers, [{ name: "docs", ...docs }]);
	assert.deepEqual(resolveSharedMcp(access, digest), [
		{
			name: "docs",
			command: "/usr/bin/env",
			args: ["-i", "-C", "/", "PATH=/usr/bin:/bin", docs.command, "--stdio"],
			env: [],
		},
	]);
	for (const override of [{ trustedLocal: false }, { enabled: false }, { machineFile: false }])
		assert.throws(() => resolveSharedMcp({ ...access, ...override }, digest));
	f.write({ docs: { ...docs, args: [] } });
	assert.throws(() => resolveSharedMcp(access, digest));
	fs.unlinkSync(f.path);
	assert.throws(() => resolveSharedMcp(access, digest));
});

it("does not forward unsupported entries, configuration secrets, project paths or errors", (t) => {
	const f = fixture(t);
	const bad = [
		{ env: { KEY: "CANARY" } },
		{ cwd: "/" },
		{ url: "https://host" },
		{ args: ["CANARY"] },
		{ args: [`\${KEY}`] },
		{ enabled: false },
		{ headers: {} },
		{ type: "http" },
		{ command: "mcp-docs" },
		{ command: "/usr/bin/../bin/mcp-docs" },
		{ command: "/usr/bin/bash" },
		{ args: ["--stdio", "CANARY"] },
	];
	f.write({
		docs,
		...Object.fromEntries(bad.map((entry, i) => [`bad${i}`, { ...docs, ...entry }])),
		"roam-delegate": docs,
	});
	assert.deepEqual(listSharedMcpNames(gate), ["docs"]);
	for (const i of bad.keys())
		assert.throws(
			() => reviewSharedMcp({ ...access, names: [`bad${i}`] }),
			/^Error: Shared MCP unavailable or changed\. Check permissions and review again\.$/,
		);
	fs.chmodSync(f.path, 0o666);
	assert.deepEqual(listSharedMcpNames(gate), []);
	fs.chmodSync(f.path, 0o600);
	fs.mkdirSync(join(f.home, ".pi"));
	const project = join(f.home, ".pi/mcp.json");
	fs.renameSync(f.path, project);
	fs.symlinkSync(project, f.path);
	assert.deepEqual(listSharedMcpNames(gate), []);
});

it("pins the signed-in Executor target independently and rejects stale or writable binaries", (t) => {
	const f = fixture(t);
	fs.mkdirSync(join(f.home, ".local/bin"), { recursive: true });
	for (const [key, value] of Object.entries({
		XDG_CONFIG_HOME: ".config",
		XDG_DATA_HOME: ".local/share",
		XDG_CACHE_HOME: ".cache",
	})) {
		const old = process.env[key];
		t.after(() => {
			if (old === undefined) delete process.env[key];
			else process.env[key] = old;
		});
		process.env[key] = join(f.home, value);
	}
	const target = join(f.home, "executor");
	fs.writeFileSync(target, "fixture, never executed", { mode: 0o700 });
	fs.symlinkSync(target, join(f.home, ".local/bin/executor"));
	const selected = { ...gate, machineFile: false, names: ["executor"] };
	assert.deepEqual(listSharedMcpNames(gate), ["executor"]);
	const { digest } = reviewSharedMcp(selected);
	assert.deepEqual(resolveSharedMcp(selected, digest), [
		{
			name: "executor",
			command: "/usr/bin/env",
			args: [
				"-i",
				"-C",
				"/",
				"PATH=/usr/bin:/bin",
				`HOME=${f.home}`,
				`XDG_CONFIG_HOME=${f.home}/.config`,
				`XDG_DATA_HOME=${f.home}/.local/share`,
				`XDG_CACHE_HOME=${f.home}/.cache`,
				target,
				"mcp",
			],
			env: [],
		},
	]);
	f.write({ executor: docs });
	assert.deepEqual(listSharedMcpNames(gate), ["executor"]);
	process.env.XDG_CACHE_HOME = join(f.home, "other");
	assert.throws(() => resolveSharedMcp(selected, digest));
	process.env.XDG_CACHE_HOME = join(f.home, ".cache");
	fs.appendFileSync(target, "changed");
	assert.throws(() => resolveSharedMcp(selected, digest));
	fs.chmodSync(target, 0o777);
	assert.deepEqual(listSharedMcpNames(gate), []);
});
