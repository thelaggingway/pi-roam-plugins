// The instabox CLI's own device sign-in, run by Pi's server: `instabox login --no-browser` prints a page and a code,
// waits until someone entered the code there, and keeps the sign-in in its file. The page shows the two; no token
// passes through here.

import { type ChildProcess, execFile, spawn } from "node:child_process";
import type { Login } from "./contract.ts";

/** A code ends after 5 minutes; the CLI is ended a little later, should it wait on. */
const WAIT_MS = 6 * 60_000;
const SAID_MAX = 8192;
/** The network cut the line before a code came: worth another try, this often and this far apart. */
const CUT = /EOF|connection reset|connection refused|timeout|no such host/i;
const TRIES = 5;
const AGAIN_MS = 4000;
/** Without a code by then, the try is taken for cut off too. */
const CODE_MS = 20_000;

export class CliLogin {
	readonly #env: NodeJS.ProcessEnv;
	readonly #show: (login: Login) => void;
	readonly #done: () => Promise<void>;
	#child: ChildProcess | undefined;
	#again: NodeJS.Timeout | undefined;

	/** `show` gets each state; `done` runs once the CLI signed in. */
	constructor(env: NodeJS.ProcessEnv, show: (login: Login) => void, done: () => Promise<void>) {
		this.#env = { ...env, INSTABOX_NO_TELEMETRY: "1", INSTABOX_NO_UPDATE_CHECK: "1", NO_COLOR: "1" };
		this.#show = show;
		this.#done = done;
	}

	/** Asks for a code; a login under way is dropped for the new one. */
	start(provider: "github" | "google" | undefined): void {
		this.stop();
		this.#show({ state: "starting" });
		this.#try(provider, 1);
	}

	#try(provider: "github" | "google" | undefined, count: number): void {
		const child = spawn(
			this.#cli,
			["login", "--no-browser", ...(provider === undefined ? [] : ["--provider", provider])],
			{ env: this.#env, stdio: ["ignore", "pipe", "pipe"], timeout: WAIT_MS },
		);
		this.#child = child;
		let said = "";
		const slow = setTimeout(() => child.kill(), CODE_MS);
		const current = () => this.#child === child;
		const heard = (chunk: Buffer) => {
			said = (said + chunk.toString("utf8")).slice(-SAID_MAX);
			const asked = codeIn(said);
			if (asked === undefined || !current()) return;
			clearTimeout(slow);
			this.#show({ state: "waiting", ...asked });
		};
		child.stdout.on("data", heard);
		child.stderr.on("data", heard);
		child.once("error", () => {
			clearTimeout(slow);
			if (!current()) return;
			this.#child = undefined;
			this.#show({ state: "failed", why: "The instabox CLI is not on this device." });
		});
		child.once("close", (code, signal) => {
			clearTimeout(slow);
			if (!current()) return;
			this.#child = undefined;
			const cut = codeIn(said) === undefined && (signal !== null || CUT.test(said));
			if (cut && count < TRIES) {
				this.#again = setTimeout(() => this.#try(provider, count + 1), AGAIN_MS);
				return;
			}
			if (cut)
				return this.#show({ state: "failed", why: "This device couldn't reach instabox. Try again in a minute." });
			if (code !== 0) return this.#show({ state: "failed", why: reasonIn(said) });
			this.#show({ state: "idle" });
			void this.#done();
		});
	}

	/** Ends a login under way. */
	stop(): void {
		clearTimeout(this.#again);
		const child = this.#child;
		this.#child = undefined;
		child?.kill();
		this.#show({ state: "idle" });
	}

	/** `instabox logout`: revokes the CLI's sign-in on this device and forgets it. */
	async logout(): Promise<void> {
		await new Promise<void>((resolve, reject) => {
			execFile(this.#cli, ["logout"], { env: this.#env, timeout: 20_000 }, (error) =>
				error === null ? resolve() : reject(new Error("instabox logout failed")),
			);
		});
	}

	get #cli(): string {
		return this.#env.INSTABOX_CLI || "instabox";
	}
}

/** The page and the code in what the CLI printed; `undefined` until both are there. */
export function codeIn(said: string): { url: string; code: string } | undefined {
	const url = /https:\/\/[^\s'"]+/.exec(said)?.[0];
	const code = /\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/.exec(said)?.[0];
	return url === undefined || code === undefined ? undefined : { url, code };
}

function reasonIn(said: string): string {
	const last = said
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.startsWith("instabox:") || /expired|denied|error/i.test(line))
		.at(-1);
	return (last ?? "The sign-in ended before it was done.").slice(0, 300);
}
