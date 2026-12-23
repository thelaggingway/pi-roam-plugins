// The CLI's commands read from its help, and lines of it run: by the real `instabox` where this device has one (signed
// out is enough), else by a stand-in that speaks as it does.
import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { Cli } from "../cli.server.ts";
import {
	changesServer,
	commandIn,
	endsOwn,
	groupOf,
	lineOf,
	OTHER,
	redactArgv,
	redactOutput,
	subcommandsIn,
	wordsOf,
} from "../cli-help.ts";
import type { CliRun } from "../contract.ts";

const HELP = `Usage: instabox port publish <sandbox> <port> [flags]

Publish a port.

It stays until you unpublish it.

Flags:
  --json           print JSON
  --name string    its name
  --meta value     K=V (repeatable)
  --output json    json or table
  --yes            do not ask

Environment:
  INSTABOX_API_URL   the API server

Examples:
  instabox port publish dev 3000
  instabox port publish dev 80 --name web
`;

describe("a command's help", () => {
	it("gives its arguments, flags and examples", () => {
		assert.deepEqual(commandIn(["port", "publish"], HELP), {
			path: ["port", "publish"],
			alias: false,
			usage: "instabox port publish <sandbox> <port> [flags]",
			about: "Publish a port.\n\nIt stays until you unpublish it.",
			takes: "<sandbox> <port>",
			flags: [
				{ name: "json", value: "", about: "print JSON", many: false },
				{ name: "name", value: "string", about: "its name", many: false },
				{ name: "meta", value: "value", about: "K=V (repeatable)", many: true },
			],
			examples: ["instabox port publish dev 3000", "instabox port publish dev 80 --name web"],
		});
		assert.equal(commandIn(["ports", "publish"], HELP)?.alias, true);
		assert.equal(commandIn(["completion", "zsh"], ""), undefined);
	});
});

describe("a line", () => {
	it("is split as a shell would, and written back so a shell reads the same", () => {
		const words = ["dev", "--", "echo 'a b'", "", 'say "hi"', "c d"];
		assert.deepEqual(wordsOf(`dev -- "echo 'a b'" '' "say \\"hi\\"" c\\ d`), words);
		assert.deepEqual(wordsOf(lineOf(words)).slice(1), words);
		assert.deepEqual(wordsOf("  "), []);
	});

	it("never ends Pi's own machine nor names another server, but may say either to a program in a machine", () => {
		assert.ok(endsOwn(["stop", "me"], ["m_1", "me"]));
		assert.ok(endsOwn(["resize", "m_1", "--restart"], ["m_1", "me"]));
		assert.ok(!endsOwn(["resize", "m_1", "--disk", "80"], ["m_1", "me"]));
		assert.ok(!endsOwn(["exec", "me", "--", "stop", "me"], ["m_1", "me"]));
		for (const word of ["--server=https://x", "--server", "-server", "--ca-cert", "--insecure-skip-verify"])
			assert.ok(changesServer(["ls", word]), word);
		assert.ok(!changesServer(["exec", "dev", "--", "curl", "--server"]));
	});
});

describe("the CLI on this device", () => {
	let home: string;
	let env: NodeJS.ProcessEnv;
	let runs: readonly CliRun[] = [];
	before(async () => {
		home = await mkdtemp(join(tmpdir(), "instabox-cli-test-"));
		const stand = join(home, "instabox");
		await writeFile(
			stand,
			`#!/bin/sh
[ -n "$INSTABOX_API_KEY" ] && echo "a key came through" && exit 9
case "$*" in
--version) echo "instabox test";;
"__complete --cur= --") echo "exec stop ssh port ports secrets keys";;
"__complete --cur= -- "*) echo "prod-machine-should-never-be-probed";;
"help keys") printf 'Usage: instabox keys <command> [flags]\\n\\nAPI keys.\\n\\nCommands:\\n  ls   list keys\\n';;
"help keys ls") printf 'Usage: instabox keys ls [flags]\\n\\nList keys.\\n';;
"help port"|"help ports") printf 'Usage: instabox port <command> [flags]\\n\\nPorts.\\n\\nCommands:\\n  publish <sandbox> <port>   publish it\\n';;
"help port publish"|"help ports publish") cat '${join(home, "help")}';;
"help exec") printf 'Usage: instabox exec <id-or-name> [flags] -- <cmd...>\\n\\nRun it.\\n';;
"help stop") printf 'Usage: instabox stop <id-or-name>\\n\\nStop it.\\n';;
"help ssh") printf 'Usage: instabox ssh <id-or-name>\\n\\nSSH into it.\\n';;
"help secrets") printf 'Usage: instabox secrets <command> [flags]\\n\\nSecrets.\\n\\nCommands:\\n  set NAME   save a secret\\n';;
"help secrets set") printf 'Usage: instabox secrets set NAME [flags]\\n\\nSave it.\\n';;
"ssh "*) echo "BUG: ssh was invoked during discovery!" >&2; exit 99;;
"exec slow") echo first; exec sleep 30;;
"secrets set "*) echo 'created ibk_1234567890abcdef and whsec_fedcba0987654321 and https://x/?_token=abc.def.123';;
exec*) echo "$#:$3"; cat; exit 4;;
esac
`,
		);
		await writeFile(join(home, "help"), HELP);
		await chmod(stand, 0o755);
		env = { PATH: process.env.PATH, HOME: home, INSTABOX_CLI: stand, INSTABOX_API_KEY: "ibk_other" };
	});
	after(() => rm(home, { recursive: true, force: true }));

	const until = async (done: () => boolean) => {
		for (const end = Date.now() + 10_000; !done(); await new Promise((next) => setTimeout(next, 20)))
			if (Date.now() > end) throw new Error(`it never came: ${JSON.stringify(runs)}`);
	};

	it("lists its commands once each, runs a line without a shell, and stops one", async () => {
		const cli = new Cli(env, async () => "m_1");
		cli.watch((now) => {
			runs = now;
		}, undefined);
		const { version, commands } = await cli.catalogue();
		assert.equal(version, "instabox test");
		assert.deepEqual(commands.map(({ path }) => path.join(" ")).sort(), [
			"exec",
			"port publish",
			"secrets set",
			"ssh",
			"stop",
		]);
		assert.equal(commands.find(({ path }) => path[0] === "port")?.asks, true);

		await cli.run(["exec", "dev", "$(id); a  b"], "typed in");
		await until(() => runs[0]?.state === "failed");
		assert.equal(runs[0]?.code, 4);
		assert.equal(runs[0]?.out, "3:$(id); a  b\ntyped in");

		const slow = await cli.run(["exec", "slow"], undefined);
		await until(() => runs[0]?.out === "first\n");
		cli.stop(slow);
		await until(() => runs[0]?.state === "stopped");

		for (const argv of [
			["stop", "m_1"],
			["stop", hostname().replace(/^instabox-/, "")],
			["evil"],
			["exec", "--server", "x"],
			["keys", "ls"],
			["key", "create", "--name", "ci"],
		])
			await assert.rejects(cli.run(argv, undefined), argv.join(" "));
	});

	it("redacts secrets from stored command lines and output", async () => {
		assert.deepEqual(redactArgv(["secrets", "set", "OPENAI_API_KEY=sk-secret123456"]), [
			"secrets",
			"set",
			"OPENAI_API_KEY=[REDACTED]",
		]);
		assert.deepEqual(redactArgv(["keys", "ls", "--token", "ibk_abcdef123456"]), [
			"keys",
			"ls",
			"--token",
			"[REDACTED]",
		]);
		assert.equal(redactOutput("key=ibk_1234567890abcdef tok=whsec_abcdef12345678"), "key=[REDACTED] tok=[REDACTED]");
		assert.deepEqual(subcommandsIn("Commands:\n  set NAME  save\n  ls        list\n\nFlags:"), ["set", "ls"]);

		const cli = new Cli(env, async () => "m_1");
		cli.watch((now) => {
			runs = now;
		}, undefined);
		await cli.run(["secrets", "set", "MY_KEY=supersecretvalue"], undefined);
		await until(() => runs[0]?.state === "done");
		assert.ok(!runs[0]!.line.includes("supersecretvalue"), runs[0]!.line);
		assert.ok(runs[0]!.line.includes("MY_KEY=[REDACTED]"), runs[0]!.line);
		assert.ok(!runs[0]!.out.includes("ibk_1234567890abcdef"), runs[0]!.out);
		assert.ok(!runs[0]!.out.includes("whsec_fedcba0987654321"), runs[0]!.out);
		assert.ok(!runs[0]!.out.includes("abc.def.123"), runs[0]!.out);
	});

	it("knows every command the real one lists", async (t) => {
		const cli = new Cli({ PATH: process.env.PATH, HOME: home }, async () => undefined);
		const known = await cli.catalogue().catch(() => undefined);
		if (known === undefined) return t.skip("no instabox here");
		assert.ok(known.commands.length > 100, `${known.commands.length} commands`);
		for (const { path, usage } of known.commands) {
			assert.ok(usage.startsWith("instabox "), path.join(" "));
			assert.notEqual(groupOf(path), OTHER, `${path.join(" ")} has no group`);
		}
		const flags = known.commands.find(({ path }) => path.join(" ") === "create")?.flags ?? [];
		assert.ok(flags.length > 25 && flags.some(({ name, many }) => name === "allow-domain" && many));
	});
});
