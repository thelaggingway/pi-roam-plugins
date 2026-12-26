import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import { it } from "node:test";
import { openLocalRoam } from "../local-roam.server.ts";

const id = "01a2b0d1-89f1-774f-832d-223d73a37aef";
const prompt = "  test\n'$() --steer ✓  ";
const send = ["threads", "send", id, "--prompt", prompt];
function run(bin: string, args: string[]) {
	return new Promise<{ code: number | string; stdout: string; stderr: string }>((resolve) => {
		execFile("roam", args, { env: { PATH: bin }, timeout: 5000 }, (error, stdout, stderr) =>
			resolve({ code: error ? (error.code ?? -1) : 0, stdout, stderr }),
		);
	});
}

it("installs a private turn-only command and forwards literal prompt text once", async (t) => {
	const calls: unknown[] = [];
	const receipt = { status: "accepted", requestId: "review-1" };
	const { bin, close } = await openLocalRoam(async (raw) => {
		calls.push(raw);
		return JSON.stringify({ ...receipt, private: "hidden" });
	});
	t.after(close);
	for (const path of [bin, join(bin, "roam")]) assert.equal(statSync(path).mode & 0o777, 0o700);
	const help = await run(bin, ["--help"]);
	assert.equal(help.code, 0);
	assert.match(help.stdout, /threads send <id> --prompt TEXT/);
	assert.deepEqual(await run(bin, send), { code: 0, stdout: `${JSON.stringify(receipt)}\n`, stderr: "" });
	assert.deepEqual(calls, [{ action: "existing", child: id, text: prompt }]);
	close();
	assert.equal(existsSync(bin), false);
	assert.equal((await run(bin, send)).code, "ENOENT");
});

it("rejects extra options, URLs, malformed prompts and direct socket overrides before review", async (t) => {
	let count = 0;
	const { bin, close } = await openLocalRoam(async () => {
		count++;
		return "";
	});
	t.after(close);
	for (const args of [
		[...send, "--steer"],
		["--url", "https://other", ...send],
		send.with(2, `https://other/-/session/${id}`),
		send.with(3, "--override"),
		send.with(4, " "),
		send.with(4, "x".repeat(12001)),
		["config"],
	])
		assert.equal((await run(bin, args)).code, 2);
	for (const raw of [
		{ action: "launch", child: id, text: prompt },
		{ action: "existing", child: id, text: prompt, steer: true },
	]) {
		const socket = createConnection(join(bin, "p.sock"));
		socket.write(`${JSON.stringify({ arguments: raw })}\n`);
		let response = "";
		for await (const chunk of socket) response += chunk;
		assert.equal(JSON.parse(JSON.parse(response).text).status, "unknown");
	}
	assert.equal(count, 0);
});

it("fails closed without echoing errors or unconfirmed receipts", async (t) => {
	const replies = [
		"Denied by user.",
		'{"status":"denied","reason":"hidden"}',
		'{"status":"accepted"}',
		'{"status":"accepted","requestId":1}',
		"hidden",
	];
	const { bin, close } = await openLocalRoam(async () => {
		const reply = replies.shift();
		if (!reply) throw new Error("hidden");
		return reply;
	});
	t.after(close);
	for (const status of ["denied", "denied", "unknown", "unknown", "unknown", "unknown"]) {
		assert.deepEqual(await run(bin, send), { code: 1, stdout: "", stderr: `${JSON.stringify({ status })}\n` });
	}
});

it("closing a turn disconnects pending commands even if acceptance arrives later", async (t) => {
	const started = Promise.withResolvers<void>();
	const review = Promise.withResolvers<string>();
	const { bin, close } = await openLocalRoam(async () => {
		started.resolve();
		return review.promise;
	});
	t.after(close);
	const pending = run(bin, send);
	await started.promise;
	close();
	review.resolve('{"status":"accepted","requestId":"late"}');
	assert.equal((await pending).code, 1);
});
