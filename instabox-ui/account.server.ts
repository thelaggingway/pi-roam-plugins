// The instabox account behind the owner's object: every request to the API, with the sign-in of the moment, and its
// refusals in the API's words. A token refused with 401 is renewed once (the CLI's); the request is then sent again.

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Context, invalid } from "@earendil-works/pi-roam/v1";
import { list, record, text } from "../shared/json.ts";
import { type Asked, ask, bodyOf, type Send, segments, within } from "../shared/upstream.server.ts";
import type { Action, Files, Fleet, Logs, Org, Sample, Snapshot, Usage } from "./contract.ts";
import { demoApi } from "./demo.server.ts";
import { messages } from "./messages.ts";
import { type ChangeName, changeOf, filled, READS, type Read, redacted, WAKING } from "./operations.ts";
import { costOf, filesOf, logsOf, machineOf, portOf, sampleOf, snapshotOf, usageOf } from "./shapes.ts";
import { apiBase, type SignIn, SignIns } from "./sign-in.server.ts";

const TIMEOUT_MS = 30_000;
/** A command run in a machine: longer than the page lets one take. */
const EXEC_MS = 130_000;
const HOUR = 3_600_000;

type Call = Omit<Asked, "signal" | "path"> & { readonly path: readonly string[]; readonly timeoutMs?: number };

export class Account {
	readonly api: string;
	readonly #signIns: SignIns;
	readonly #send: Send;
	readonly #demo = demoApi();
	readonly #self: Promise<string | undefined>;

	constructor(env: NodeJS.ProcessEnv, send: Send = fetch) {
		this.api = apiBase(env);
		this.#signIns = new SignIns(env);
		this.#send = send;
		this.#self = ownMachine(env);
	}

	async source(): Promise<SignIn["source"]> {
		return (await this.#signIns.now()).source;
	}

	async who(ctx: Context): Promise<{ login: string; orgs: Org[] }> {
		const [me, orgs] = await Promise.all([this.#get(ctx, "me"), this.#get(ctx, "orgs")]);
		return {
			login: text(me.login),
			orgs: list(orgs.orgs).map((org) => ({ id: text(org.id), name: text(org.name) || text(org.id) })),
		};
	}

	async fleet(org: string, ctx: Context): Promise<Fleet> {
		const self = await this.#self;
		const [machines, ports, costs] = await Promise.all([
			this.#machines(ctx),
			this.#get(ctx, "ports"),
			this.#get(ctx, ["usage", "machines"], { org, limit: "100" }),
		]);
		const now = Date.now();
		const own = machines.map((json) => machineOf(json, now, self)).filter((machine) => machine.org === org);
		const ids = new Set(own.map((machine) => machine.id));
		return {
			machines: own,
			ports: list(ports.ports)
				.map(portOf)
				.filter((port) => ids.has(port.machine)),
			costs: list(costs.machines).map(costOf),
		};
	}

	async metrics(machine: string, hours: 1 | 24, ctx: Context): Promise<{ samples: Sample[] }> {
		// The API refuses a start older than 24 hours: a little inside it, for a clock that differs.
		const since = new Date(Date.now() - hours * HOUR + (hours === 24 ? 120_000 : 0)).toISOString();
		const { metrics } = await this.#get(ctx, ["machines", machine, "metrics"], { since });
		return { samples: list(metrics).map(sampleOf) };
	}

	async logs(machine: string, ctx: Context): Promise<Logs> {
		return logsOf(await this.#get(ctx, ["machines", machine, "logs"], { tail: "500" }));
	}

	async files(machine: string, path: string, ctx: Context): Promise<Files> {
		await this.#awake(machine, ctx);
		return filesOf(await this.#get(ctx, ["machines", machine, "files"], { path }));
	}

	async snapshots(org: string, ctx: Context): Promise<{ snapshots: Snapshot[] }> {
		const { snapshots } = await this.#get(ctx, "snapshots");
		return {
			snapshots: list(snapshots)
				.map(snapshotOf)
				.filter((snapshot) => snapshot.org === org)
				.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)),
		};
	}

	async usage(org: string, ctx: Context): Promise<Usage> {
		const [usage, machines] = await Promise.all([
			this.#get(ctx, "usage", { org }),
			this.#get(ctx, ["usage", "machines"], { org, limit: "100" }),
		]);
		return usageOf(org, usage, machines);
	}

	async act(machine: string, action: Action, confirm: string | undefined, ctx: Context): Promise<void> {
		if (action !== "start" && action !== "resume" && machine === (await this.#self))
			throw invalid("args", "instabox: Pi runs on this machine", { message: messages.message("self") });
		if (action !== "delete") return void (await this.#change(ctx, "POST", ["machines", machine, action]));
		if (confirm !== machine) throw unconfirmed();
		await this.#change(ctx, "DELETE", ["machines", machine], { headers: { "x-confirm-delete": machine } });
	}

	async setAutoPause(machine: string, seconds: number, ctx: Context): Promise<void> {
		await this.#change(ctx, "PATCH", ["machines", machine], { body: { autoSuspendAfterSeconds: seconds } });
	}

	async saveSnapshot(machine: string, name: string, ctx: Context): Promise<void> {
		await this.#change(ctx, "POST", ["machines", machine, "snapshots"], { body: { name } });
	}

	async deleteSnapshot(snapshot: string, confirm: string, ctx: Context): Promise<void> {
		if (confirm !== snapshot) throw unconfirmed();
		await this.#change(ctx, "DELETE", ["snapshots", snapshot], { headers: { "x-confirm-delete": snapshot } });
	}

	async unpublish(machine: string, port: number, ctx: Context): Promise<void> {
		await this.#change(ctx, "DELETE", ["machines", machine, "ports", String(port)]);
	}

	/** One of `READS`, without its credentials. */
	async read(
		name: Read,
		params: Readonly<Record<string, string>>,
		query: Readonly<Record<string, string>> | undefined,
		ctx: Context,
	): Promise<unknown> {
		const path = pathOf(READS[name], params);
		if (WAKING.has(name)) await this.#awake(params.machine ?? "", ctx);
		return redacted(await this.#call({ method: "GET", path, query }, ctx), name);
	}

	/** One of `CHANGES`; one that destroys only with its `confirm`, one that ends the machine never on Pi's own. */
	async change(
		name: ChangeName,
		params: Readonly<Record<string, string>>,
		body: unknown,
		confirm: string | undefined,
		ctx: Context,
	): Promise<unknown> {
		const change = changeOf(name);
		const path = pathOf(change.path, params);
		if (change.confirm !== undefined && confirm !== params[change.confirm]) throw unconfirmed();
		// A resize that restarts, a restore, a limit on its run or its network: each would cut Pi off with its machine.
		const { apply, maxRunMinutes, networkPolicy } = record(body);
		const cuts = apply !== undefined || maxRunMinutes !== undefined || networkPolicy !== undefined;
		const ends = change.ends === true || (name === "machine.update" && cuts);
		if (ends && params.machine !== undefined && params.machine === (await this.#self))
			throw invalid("args", "instabox: Pi runs on this machine", { message: messages.message("self") });
		if (name === "machine.exec") await this.#awake(params.machine ?? "", ctx);
		const answer = await this.#change(ctx, change.method, path, {
			...(body === undefined || body === null ? {} : { body }),
			timeoutMs: name === "machine.exec" ? EXEC_MS : TIMEOUT_MS,
		});
		return change.once === true ? answer : redacted(answer, name);
	}

	/** Refuses unless `machine` runs, asked right before what would resume a paused one. */
	async #awake(machine: string, ctx: Context): Promise<void> {
		const { state } = await this.#get(ctx, ["machines", machine]);
		if (state !== "running")
			throw invalid("args", "instabox: the machine isn't running", { message: messages.message("notRunning") });
	}

	/** Every machine of the account, all pages. */
	async #machines(ctx: Context): Promise<ReturnType<typeof list>> {
		const found: ReturnType<typeof list>[number][] = [];
		const seen = new Set<string>();
		for (let cursor = ""; ; ) {
			const page = await this.#get(ctx, "machines", cursor === "" ? undefined : { cursor });
			found.push(...list(page.machines));
			cursor = text(page.nextCursor) || text(page.cursor);
			// A cursor answered twice would go round for ever.
			if (cursor === "" || seen.has(cursor)) return found;
			seen.add(cursor);
		}
	}

	async #get(ctx: Context, path: string | readonly string[], query?: Record<string, string>) {
		return record(await this.#call({ method: "GET", path: typeof path === "string" ? [path] : path, query }, ctx));
	}

	/** A change, with a key of its own: the API makes one change of a request it sees twice. */
	#change(
		ctx: Context,
		method: "POST" | "PUT" | "PATCH" | "DELETE",
		path: readonly string[],
		more: Pick<Call, "headers" | "body" | "timeoutMs"> = {},
	): Promise<unknown> {
		return this.#call({ method, path, ...more, headers: { ...more.headers, "idempotency-key": randomUUID() } }, ctx);
	}

	async #call(call: Call, ctx: Context): Promise<unknown> {
		return await this.#answer(await this.#signIns.now(), call, ctx);
	}

	/** Sends `call` as `signIn`; a CLI token the API refuses is renewed once. */
	async #answer(signIn: SignIn, call: Call, ctx: Context, again = true): Promise<unknown> {
		const path = segments("v1", ...call.path);
		if (path === undefined) throw refused("a malformed id");
		const upstream =
			signIn.source === "demo"
				? { base: this.api, key: null, send: this.#demo }
				: { base: this.api, key: signIn.token, send: this.#send };
		let status: number;
		let body: unknown;
		try {
			const response = await ask(upstream, {
				...call,
				path,
				signal: within(call.timeoutMs ?? TIMEOUT_MS, ctx.abortSignal),
			});
			status = response.status;
			body = await bodyOf(response);
		} catch (error) {
			if (ctx.abortSignal?.aborted === true) throw error;
			// Its reason stays out: a failed request's text may hold its address.
			throw invalid("args", "instabox: no answer from the API", { message: messages.message("unreachable") });
		}
		if (status >= 200 && status < 300) return body;
		if (status === 401 && again) {
			const next = await this.#signIns.renewed(signIn);
			if (next !== undefined) return await this.#answer(next, call, ctx, false);
		}
		const { message, hint } = record(record(body).error);
		const said = text(message) || `the API answered ${status}`;
		throw refused(said.includes(text(hint)) ? said : `${said} ${text(hint)}`);
	}
}

function pathOf(path: readonly string[], params: Readonly<Record<string, string>>): readonly string[] {
	const made = filled(path, params);
	if ("missing" in made) throw refused(`no ${made.missing} was named`);
	return made.path;
}

function refused(why: string) {
	return invalid("args", `instabox: ${why}`, { message: messages.message("refused", why.slice(0, 500)) });
}

function unconfirmed() {
	return invalid("args", "instabox: the confirmation names something else", { message: messages.message("confirm") });
}

/** The id of the instabox machine Pi runs on, from the file instabox writes there; `undefined` elsewhere. */
export async function ownMachine(env: NodeJS.ProcessEnv): Promise<string | undefined> {
	try {
		const about = await readFile(join(env.HOME || homedir(), "MACHINE.md"), "utf8");
		return /Machine ID \| `(m_\w+)`/.exec(about)?.[1];
	} catch {
		return undefined;
	}
}
