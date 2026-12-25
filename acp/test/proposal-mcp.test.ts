import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { createConnection } from "node:net";
import { dirname } from "node:path";
import { it } from "node:test";
import { openProposals } from "../proposal-mcp.server.ts";

const SHIM_NAME = "ROAM_ACP_PROPOSAL_SOCKET";

function start(server: { command: string; args: string[]; env: { name: string; value: string }[] }) {
	const child = spawn(server.command, server.args, {
		// Deliberately minimal env: the shim only needs its socket path, never host secrets.
		env: { [SHIM_NAME]: server.env.find((entry) => entry.name === SHIM_NAME)?.value ?? "" },
		stdio: ["pipe", "pipe", "pipe"],
	});
	let buffer = "";
	const lines: string[] = [];
	child.stdout.setEncoding("utf8");
	child.stdout.on("data", (chunk: string) => {
		buffer += chunk;
		let nl = buffer.indexOf("\n");
		while (nl >= 0) {
			lines.push(buffer.slice(0, nl));
			buffer = buffer.slice(nl + 1);
			nl = buffer.indexOf("\n");
		}
	});
	let nextId = 1;
	const skipped: Record<string, unknown>[] = [];
	async function rpc(message: Record<string, unknown>): Promise<Record<string, unknown>> {
		const id = message.id ?? nextId++;
		child.stdin.write(`${JSON.stringify({ ...message, id })}\n`);
		const deadline = Date.now() + 5000;
		for (;;) {
			if (lines.length === 0) {
				if (Date.now() > deadline) throw new Error("Timed out waiting for MCP response");
				await new Promise((resolve) => setTimeout(resolve, 5));
				continue;
			}
			const line = lines.shift();
			assert.ok(line);
			const parsed = JSON.parse(line) as Record<string, unknown>;
			if (parsed.id === id) return parsed;
			skipped.push(parsed);
		}
	}
	function stop(): Promise<void> {
		return new Promise((resolve) => {
			if (child.exitCode !== null) {
				resolve();
				return;
			}
			child.once("exit", () => resolve());
			child.kill();
		});
	}
	return { child, rpc, stop, skipped };
}

function callArgs(response: Record<string, unknown>): { text: string; isError: boolean } {
	const result = response.result as { content: { type: string; text: string }[]; isError?: boolean };
	assert.equal(result.content[0]?.type, "text");
	return { text: result.content[0]?.text ?? "", isError: result.isError === true };
}

it("opens an ephemeral 0700 socket server config and cleans up on close", () => {
	// Sync setup is wrapped: openProposals resolves once listening.
	return (async () => {
		const opened = await openProposals(async () => "ok");
		const socketPath = opened.server.env.find((entry) => entry.name === SHIM_NAME)?.value;
		assert.ok(socketPath);
		assert.equal(opened.server.command, process.execPath);
		assert.deepEqual(
			opened.server.args.map((arg) => (arg.length > 120 ? `<shim:${arg.length}>` : arg)),
			["-e", `<shim:${opened.server.args[1]?.length}>`],
		);
		assert.equal(opened.server.env.length, 1);
		assert.equal(opened.server.name, "roam-delegate");
		assert.equal(dirname(socketPath).includes("roam-mcp-"), true);
		assert.equal(statSync(dirname(socketPath)).mode & 0o777, 0o700);
		assert.equal(existsSync(socketPath), true);
		opened.close();
		assert.equal(existsSync(dirname(socketPath)), false);
		opened.close(); // idempotent
	})();
});

it("forwards bounded tool calls through the stdio shim and rejects bad input or closed servers", async () => {
	const seen: unknown[] = [];
	const opened = await openProposals(async (proposal) => {
		seen.push(proposal);
		if ((proposal as { action?: string }).action === "fail") throw new Error("simulated");
		return "Approved proposal sent for human review.";
	});
	const shim = start(opened.server);
	try {
		const init = await shim.rpc({
			jsonrpc: "2.0",
			id: 1,
			method: "initialize",
			params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "mock", version: "1" } },
		});
		assert.equal((init.result as { protocolVersion: string }).protocolVersion, "2025-03-26");

		shim.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
		shim.child.stdin.write("not json\n");
		const ping = await shim.rpc({ jsonrpc: "2.0", id: 2, method: "ping" });
		assert.deepEqual(ping.result, {});
		const parseError = shim.skipped.find((entry) => entry.id === null);
		assert.equal((parseError?.error as { code?: number } | undefined)?.code, -32700);

		const list = await shim.rpc({ jsonrpc: "2.0", id: 3, method: "tools/list" });
		const tools = (list.result as { tools: { name: string; inputSchema: { required: string[] } }[] }).tools;
		assert.equal(tools.length, 1);
		assert.equal(tools[0]?.name, "roam_delegate");
		assert.deepEqual(tools[0]?.inputSchema.required, ["action"]);

		const ok = await shim.rpc({
			jsonrpc: "2.0",
			id: 3,
			method: "tools/call",
			params: { name: "roam_delegate", arguments: { action: "launch", name: "Helper", preset: "dev" } },
		});
		assert.deepEqual(callArgs(ok), { text: "Approved proposal sent for human review.", isError: false });
		assert.deepEqual(seen[0], { action: "launch", name: "Helper", preset: "dev" });

		const bad = await shim.rpc({
			jsonrpc: "2.0",
			id: 4,
			method: "tools/call",
			params: { name: "roam_delegate", arguments: { action: "fail" } },
		});
		assert.equal(callArgs(bad).isError, true);

		const unknown = await shim.rpc({
			jsonrpc: "2.0",
			id: 5,
			method: "tools/call",
			params: { name: "other", arguments: {} },
		});
		assert.equal(callArgs(unknown).isError, true);
	} finally {
		await shim.stop();
		opened.close();
	}
	// Calling after close returns an error, never a replay.
	const after = start(opened.server);
	try {
		const closed = await after.rpc({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: { name: "roam_delegate", arguments: { action: "list" } },
		});
		assert.equal(callArgs(closed).isError, true);
	} finally {
		await after.stop();
	}
});

it("bounds socket lines and caps concurrency", async () => {
	let release!: (value: string) => void;
	const gate = new Promise<string>((resolve) => {
		release = resolve;
	});
	let calls = 0;
	const opened = await openProposals(async () => {
		calls += 1;
		return gate;
	});
	const socketPath = opened.server.env[0]?.value ?? "";
	function sendLine(line: string): Promise<string> {
		return new Promise((resolve, reject) => {
			const socket = createConnection(socketPath);
			let data = "";
			socket.setEncoding("utf8");
			socket.on("connect", () => socket.write(line));
			socket.on("data", (chunk: string) => {
				data += chunk;
			});
			socket.on("end", () => resolve(data));
			socket.on("close", () => resolve(data));
			socket.on("error", reject);
		});
	}
	try {
		const oversized = await sendLine(`${"x".repeat(300 * 1024)}\n`);
		assert.match(oversized, /too large/i);
		assert.equal(calls, 0);

		// First MAX_CONCURRENCY requests wait on the gate; extras are refused as busy.
		const pending = Array.from({ length: 4 }, (_, i) =>
			sendLine(`${JSON.stringify({ arguments: { action: "list", i } })}\n`),
		);
		await new Promise((resolve) => setTimeout(resolve, 30));
		assert.equal(calls, 4);
		const busy = await sendLine(`${JSON.stringify({ arguments: { action: "list" } })}\n`);
		assert.match(busy, /busy/i);
		release("approved");
		const replies = await Promise.all(pending);
		for (const reply of replies) assert.match(reply, /approved/);
	} finally {
		opened.close();
	}
});
