// The sign-in Pi's server sends to the instabox API: the instabox CLI's own, on this device. The CLI stays the only
// writer of its file: a token about to expire is renewed by running `instabox whoami`, never by using its refresh token
// here.

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { baseOf } from "../shared/upstream.server.ts";

const DEFAULT_API = "https://api.instabox.sh";
/** Renewed this long before its end. */
const MARGIN_MS = 60_000;
/** A renewal that changed nothing isn't tried again for this long. */
const COOLDOWN_MS = 10_000;

export type SignIn =
	| { readonly source: "cli"; readonly token: string; readonly expiresAt: number | undefined }
	| { readonly source: "demo" };
type Cli = Extract<SignIn, { source: "cli" }>;

export function apiBase(env: NodeJS.ProcessEnv): string {
	return (env.INSTABOX_API_URL === undefined ? undefined : baseOf(env.INSTABOX_API_URL)) ?? DEFAULT_API;
}

/** Finds the CLI's sign-in at each use; without one, the demo. */
export class SignIns {
	readonly #env: NodeJS.ProcessEnv;
	#renewing: Promise<void> | undefined;
	#failed: { readonly token: string; readonly at: number } | undefined;

	constructor(env: NodeJS.ProcessEnv) {
		this.#env = env;
	}

	async now(): Promise<SignIn> {
		const cli = await this.#cli();
		if (cli === undefined) return { source: "demo" };
		if (cli.expiresAt === undefined || cli.expiresAt - Date.now() > MARGIN_MS) return cli;
		return (await this.renewed(cli)) ?? cli;
	}

	/** The sign-in after `stale` was refused or ran out; `undefined`: no newer one. */
	async renewed(stale: SignIn): Promise<SignIn | undefined> {
		if (stale.source !== "cli") return undefined;
		const before = await this.#cli();
		if (before !== undefined && before.token !== stale.token) return before;
		if (this.#failed?.token === stale.token && Date.now() - this.#failed.at < COOLDOWN_MS) return undefined;
		this.#renewing ??= this.#whoami().finally(() => {
			this.#renewing = undefined;
		});
		await this.#renewing;
		const after = await this.#cli();
		if (after !== undefined && after.token !== stale.token) return after;
		this.#failed = { token: stale.token, at: Date.now() };
		return undefined;
	}

	/** The CLI's sign-in to this API; `undefined`: none. */
	async #cli(): Promise<Cli | undefined> {
		const config = this.#env.XDG_CONFIG_HOME || join(this.#env.HOME || homedir(), ".config");
		try {
			const file: unknown = JSON.parse(await readFile(join(config, "instabox", "credentials.json"), "utf8"));
			const { server, accessToken, accessExpiresAt } = file as Record<string, unknown>;
			if (typeof accessToken !== "string" || accessToken === "" || typeof server !== "string") return undefined;
			if (baseOf(server) !== apiBase(this.#env)) return undefined;
			const expiresAt = Date.parse(String(accessExpiresAt));
			return { source: "cli", token: accessToken, expiresAt: Number.isNaN(expiresAt) ? undefined : expiresAt };
		} catch {
			// No file, or one half written: signed out until it reads.
			return undefined;
		}
	}

	#whoami(): Promise<void> {
		return new Promise((resolve) => {
			const { INSTABOX_API_KEY: _drop, ...cleanEnv } = this.#env;
			execFile(
				this.#env.INSTABOX_CLI || "instabox",
				["whoami"],
				{ timeout: 20_000, env: { ...cleanEnv, INSTABOX_NO_TELEMETRY: "1" } },
				// Its answer is the file, read after; a failure leaves the file as it was.
				() => resolve(),
			);
		});
	}
}
