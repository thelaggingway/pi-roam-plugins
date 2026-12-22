#!/usr/bin/env node
// Local `pi-env` loopback launcher for testing `fleet.instabox`.
// Invoked by `@earendil-works/pi-env` `Connection({ command })` as:
//   node test/mock-launcher.mjs --machine <id> --workspace <dir> --pi-env <binary> -- serve --token <hex>
// Runs the REAL bundled `pi-env` daemon over stdio in `<dir>` so `RemoteExecutionEnv` executes
// genuine file/shell/git operations end-to-end without requiring a live cloud SSH box.

import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
let workspace = process.cwd();
let piEnvBinary = "pi-env";
let daemonArgs = [];

for (let i = 0; i < args.length; i++) {
	const arg = args[i];
	if (arg === "--") {
		daemonArgs = args.slice(i + 1);
		break;
	}
	if (arg === "--workspace" && i + 1 < args.length) {
		workspace = args[++i];
	} else if (arg === "--pi-env" && i + 1 < args.length) {
		piEnvBinary = args[++i];
	} else if (arg === "--machine" && i + 1 < args.length) {
		i++;
	}
}

mkdirSync(workspace, { recursive: true });

const child = spawn(piEnvBinary, daemonArgs, {
	cwd: workspace,
	stdio: "inherit",
	env: { ...process.env, HOME: workspace },
});

const forward = (signal) => {
	if (!child.killed) child.kill(signal);
};
process.on("SIGTERM", () => forward("SIGTERM"));
process.on("SIGINT", () => forward("SIGINT"));

child.on("error", (err) => {
	process.stderr.write(`mock-launcher: failed to spawn ${piEnvBinary}: ${err.message}\n`);
	process.exit(1);
});

child.on("exit", (code, signal) => {
	if (signal) {
		process.kill(process.pid, signal);
	} else {
		process.exit(code ?? 0);
	}
});
