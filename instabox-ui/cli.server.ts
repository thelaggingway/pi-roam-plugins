// The instabox CLI on Pi's server: its commands as it lists them itself, and lines of it run for the owner, each with
// its output as it comes. No shell is between: a line is its words. A run goes on when the page leaves.

import { type ChildProcess, execFile, spawn } from "node:child_process";
import { hostname } from "node:os";
import { invalid } from "@earendil-works/pi-roam/v1";
import {
	asksFirst,
	changesServer,
	commandIn,
	endsOwn,
	isBlockedCommand,
	lineOf,
	needsTerminal,
	redactArgv,
	redactOutput,
	subcommandsIn,
} from "./cli-help.ts";
import type { CliCommand, CliRun } from "./contract.ts";
import { messages } from "./messages.ts";

const HELP_MS = 15_000;
/** Helps read at once: each is a short-lived process. */
const AT_ONCE = 8;
/** The most of a run's output that is kept: its end. */
const KEPT = 64_000;
const RUNS_MAX = 8;
/** Output is told this often at most. */
const TELL_MS = 150;

type Catalogue = { readonly version: string; readonly commands: readonly CliCommand[] };
type Running = { child: ChildProcess; out: string; told: NodeJS.Timeout | undefined };

export class Cli {
	readonly #env: NodeJS.ProcessEnv;
	readonly #own: () => Promise<string | undefined>;
	readonly #watchers = new Set<(runs: readonly CliRun[]) => void>();
	readonly #running = new Map<string, Running>();
	#runs: readonly CliRun[] = [];
	#catalogue: Promise<Catalogue> | undefined;
	#count = 0;

	/** `own` answers the id of the machine Pi runs on. */
	constructor(env: NodeJS.ProcessEnv, own: () => Promise<string | undefined>) {
		// The CLI's own sign-in alone: a key in the environment would act as somebody else than the page says.
		const { INSTABOX_API_KEY: _key, ...rest } = env;
		this.#env = { ...rest, INSTABOX_NO_TELEMETRY: "1", INSTABOX_NO_UPDATE_CHECK: "1", NO_COLOR: "1" };
		this.#own = own;
	}

	/** Tells `show` the runs, now and each time one changes, until `signal` ends it. */
	watch(show: (runs: readonly CliRun[]) => void, signal: AbortSignal | undefined): void {
		show(this.#runs);
		this.#watchers.add(show);
		signal?.addEventListener("abort", () => this.#watchers.delete(show), { once: true });
	}

	/** Every command with its help, read once per version. */
	async catalogue(): Promise<Catalogue> {
		const version = (await this.#said(["--version"])).trim();
		const known = await this.#catalogue?.catch(() => undefined);
		if (known?.version === version) return known;
		this.#catalogue = this.#read(version);
		return await this.#catalogue;
	}

	/** Runs the line `argv` with `input` on its stdin; its output is in the runs. Answers the run's id. */
	async run(argv: readonly string[], input: string | undefined): Promise<string> {
		if (isBlockedCommand(argv)) throw no("apiKeysDisabled");
		const { commands } = await this.catalogue();
		const command = commands
			.filter(({ path }) => path.every((word, at) => argv[at] === word))
			.sort((a, b) => b.path.length - a.path.length)[0];
		if (command === undefined || needsTerminal(command.path)) throw no("noCommand");
		if (changesServer(argv)) throw no("otherServer");
		const id = await this.#own();
		// Its name too: instabox names the guest `instabox-<name>`.
		const own = id === undefined ? [] : [id, hostname().replace(/^instabox-/, "")];
		if (endsOwn(argv, own)) throw no("self");
		const run = `r${++this.#count}`;
		const child = spawn(this.#bin, [...argv], { env: this.#env, stdio: ["pipe", "pipe", "pipe"] });
		const running: Running = { child, out: "", told: undefined };
		this.#running.set(run, running);
		this.#runs = [
			{ run, line: lineOf(redactArgv(argv)), state: "running" as const, code: null, out: "", at: Date.now() },
			...this.#runs,
		].slice(0, RUNS_MAX);
		this.#tell();
		const heard = (chunk: Buffer) => {
			running.out = redactOutput((running.out + chunk.toString("utf8")).slice(-KEPT));
			running.told ??= setTimeout(() => {
				running.told = undefined;
				this.#change(run, { out: running.out });
			}, TELL_MS);
		};
		child.stdout.on("data", heard);
		child.stderr.on("data", heard);
		child.once("error", () => {
			running.out = "The instabox CLI is not on this device.";
		});
		child.once("close", (code, signal) => {
			clearTimeout(running.told);
			this.#running.delete(run);
			this.#change(run, {
				out: running.out,
				code,
				state: signal !== null ? "stopped" : code === 0 ? "done" : "failed",
			});
		});
		// A command that reads no input may end before it is written.
		child.stdin.on("error", () => {});
		child.stdin.end(input ?? "");
		return run;
	}

	/** Interrupts a run, as Ctrl-C does. */
	stop(run: string): void {
		this.#running.get(run)?.child.kill("SIGINT");
	}

	#change(run: string, change: Partial<CliRun>): void {
		this.#runs = this.#runs.map((one) => (one.run === run ? { ...one, ...change } : one));
		this.#tell();
	}

	#tell(): void {
		for (const show of this.#watchers) show(this.#runs);
	}

	async #read(version: string): Promise<Catalogue> {
		// Top-level completion only (zero positional args): never run __complete on a command or append -h to a completion,
		// because signed-in completions return live sandbox names (e.g. `ssh <machine>`). Always use read-only `help`.
		const top = (await this.#said(["__complete", "--cur=", "--"]))
			.split(/\s+/)
			.filter((word) => /^[a-z][a-z0-9-]*$/.test(word) && !isBlockedCommand([word]));
		const topHelps = await each(top, async (word) => [word, await this.#said(["help", word])] as const);
		const leaf: CliCommand[] = [];
		const subPaths: [string, string][] = [];
		for (const [word, help] of topHelps) {
			const command = commandIn([word], help);
			if (command === undefined || command.alias) continue;
			const subs = subcommandsIn(help);
			if (subs.length === 0) leaf.push({ ...command, asks: asksFirst(help) });
			else for (const sub of subs) subPaths.push([word, sub]);
		}
		const subRead = await each(subPaths, async (path) => {
			const help = await this.#said(["help", ...path]);
			const command = commandIn(path, help);
			return command === undefined || command.alias ? [] : [{ ...command, asks: asksFirst(help) }];
		});
		return { version, commands: [...leaf, ...subRead.flat()] };
	}

	/** What a line that asks nobody anything printed. */
	#said(argv: readonly string[]): Promise<string> {
		return new Promise((resolve, reject) => {
			execFile(this.#bin, [...argv], { env: this.#env, timeout: HELP_MS }, (error, stdout) => {
				if (error !== null && (error as NodeJS.ErrnoException).code === "ENOENT") reject(no("noCli"));
				else resolve(stdout);
			}).stdin?.end();
		});
	}

	get #bin(): string {
		return this.#env.INSTABOX_CLI || "instabox";
	}
}

/** `work` over `items`, `AT_ONCE` at a time, its answers in their order. */
async function each<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
	const answers: R[] = [];
	let next = 0;
	const worker = async () => {
		for (let at = next++; at < items.length; at = next++) answers[at] = await work(items[at]!);
	};
	await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker));
	return answers;
}

function no(why: "noCommand" | "otherServer" | "self" | "noCli" | "apiKeysDisabled") {
	return invalid("args", `instabox: ${why}`, { message: messages.message(why) });
}
