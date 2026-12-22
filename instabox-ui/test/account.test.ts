// The proxy path against a stand-in API over real HTTP: the token goes in the header and nowhere else, a delete names
// its machine, a paused machine's files aren't read, a refused CLI token is renewed once, signing in runs the
// CLI's device code, and only the owner gets in.
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	owner as machineOwner,
	person,
	refused,
	type TestServer,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { Account } from "../account.server.ts";
import { Instabox } from "../contract.ts";
import { READ_NAMES, redacted } from "../operations.ts";
import { instaboxPlugin } from "../plugin.ts";

type Seen = { readonly line: string; readonly auth: string | undefined; readonly headers: IncomingMessage["headers"] };

let api: Server;
let base: string;
let seen: Seen[];
/** The token the stand-in takes. */
let good: string;
let home: string;

const MACHINES = [
	{
		id: "m_1",
		name: "one",
		state: "running",
		orgId: "o",
		spec: { vcpus: 2, memMiB: 4096 },
		autoSuspendAfterSeconds: 0,
	},
	{ id: "m_2", name: "two", state: "suspended", orgId: "o", spec: { vcpus: 4, memMiB: 8192 } },
	{ id: "m_3", name: "other org", state: "running", orgId: "p", spec: {} },
];

beforeEach(async () => {
	seen = [];
	good = "ibk_good";
	home = await mkdtemp(join(tmpdir(), "yash-instabox-"));
	api = createServer((request, response) => {
		const url = new URL(request.url ?? "/", "http://x");
		seen.push({
			line: `${request.method} ${url.pathname}${url.search}`,
			auth: request.headers.authorization,
			headers: request.headers,
		});
		const answer = (status: number, body: unknown) => {
			response.writeHead(status, { "content-type": "application/json" });
			response.end(JSON.stringify(body));
		};
		if (request.headers.authorization !== `Bearer ${good}`)
			return answer(401, { error: { code: "invalid_key", message: "invalid API key" } });
		if (url.pathname === "/v1/me") return answer(200, { login: "ann" });
		if (url.pathname === "/v1/orgs") return answer(200, { orgs: [{ id: "o", name: "Org" }] });
		if (url.pathname === "/v1/machines") return answer(200, { machines: MACHINES });
		if (url.pathname === "/v1/ports")
			return answer(200, {
				ports: [
					{
						machineId: "m_1",
						port: 3000,
						url: "https://x",
						token: "port-secret",
						tokenUrl: "https://x?_token=port-secret",
					},
				],
			});
		if (url.pathname === "/v1/usage/machines")
			return answer(200, { machines: [{ id: "m_1", computeUSD: 2, diskUSD: 1 }] });
		if (url.pathname === "/v1/redirect") return answer(302, {});
		const machine = MACHINES.find(({ id }) => url.pathname.startsWith(`/v1/machines/${id}`));
		if (machine === undefined) return answer(404, { error: { message: "no such machine", hint: "Look again." } });
		if (url.pathname.endsWith("/files"))
			return answer(200, {
				path: "/",
				type: "dir",
				entries: [
					{ name: "b", type: "file" },
					{ name: "a", type: "dir" },
				],
			});
		answer(request.method === "GET" ? 200 : 202, machine);
	});
	await new Promise<void>((done) => api.listen(0, "127.0.0.1", done));
	base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});

afterEach(async () => {
	await new Promise((done) => api.close(done));
	await rm(home, { recursive: true, force: true });
});

const env = (more: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
	PATH: process.env.PATH,
	HOME: home,
	INSTABOX_API_URL: base,
	...more,
});

/** The CLI's file with `token`, as `instabox login` leaves it. */
async function cliFile(token: string): Promise<void> {
	const folder = join(home, ".config", "instabox");
	await mkdir(folder, { recursive: true });
	await writeFile(join(folder, "credentials.json"), credentials(token));
}

const credentials = (token: string) =>
	JSON.stringify({ server: base, accessToken: token, accessExpiresAt: new Date(Date.now() + 3_600_000) });

async function signedIn(): Promise<Account> {
	await cliFile("ibk_good");
	return new Account(env());
}

/** An `instabox` that answers `command` with the shell line `does`. */
async function fakeCli(command: string, does: string): Promise<string> {
	const cli = join(home, "instabox");
	await writeFile(cli, `#!/bin/sh\n[ "$1" = ${command} ] || exit 1\n${does}\n`);
	await chmod(cli, 0o755);
	return cli;
}

describe("the account", () => {
	it("sends the key as a bearer token and answers only what the app shows", async () => {
		const account = await signedIn();
		assert.equal(await account.source(), "cli");
		const fleet = await account.fleet("o", context);
		assert.deepEqual(
			fleet.machines.map(({ id, lifecycle }) => [id, lifecycle]),
			[
				["m_1", "running"],
				["m_2", "paused"],
			],
		);
		assert.equal(fleet.machines[0]?.problems[0]?.label, "Auto-pause off");
		assert.equal(fleet.costs[0]?.usd, 3);
		assert.ok(seen.every(({ auth }) => auth === "Bearer ibk_good"));
		assert.ok(!seen.some(({ line }) => line.includes("ibk_")));
		const said = JSON.stringify(fleet);
		assert.ok(!said.includes("ibk_") && !said.includes("port-secret"), "no key and no port token in an answer");
	});

	it("deletes only with the machine's id, and tells the API so", async () => {
		const account = await signedIn();
		await refused(account.act("m_1", "delete", undefined, context), "invalid");
		await refused(account.act("m_1", "delete", "m_2", context), "invalid");
		assert.equal(seen.length, 0);
		await account.act("m_1", "delete", "m_1", context);
		assert.equal(seen[0]?.line, "DELETE /v1/machines/m_1");
		assert.equal(seen[0]?.headers["x-confirm-delete"], "m_1");
		assert.ok(seen[0]?.headers["idempotency-key"]);
	});

	it("never stops the machine Pi runs on", async () => {
		await writeFile(join(home, "MACHINE.md"), "| Machine ID | `m_1` |\n");
		const account = await signedIn();
		for (const action of ["stop", "suspend"] as const)
			await refused(account.act("m_1", action, undefined, context), "invalid");
		await refused(account.act("m_1", "delete", "m_1", context), "invalid");
		assert.equal(seen.length, 0);
	});

	it("reads files of a running machine only", async () => {
		const account = await signedIn();
		assert.deepEqual(
			(await account.files("m_1", "/", context)).entries.map(({ name }) => name),
			["a", "b"],
		);
		seen = [];
		await refused(account.files("m_2", "/", context), "invalid");
		assert.deepEqual(
			seen.map(({ line }) => line),
			["GET /v1/machines/m_2"],
		);
	});

	it("keeps an id inside its path", async () => {
		const account = await signedIn();
		await refused(account.logs("..", context), "invalid");
		await account.logs("m_1/../../me", context);
		assert.deepEqual(
			seen.map(({ line }) => line),
			["GET /v1/machines/m_1%2F..%2F..%2Fme/logs?tail=500"],
		);
	});

	it("uses the CLI's sign-in and renews a refused token once with `instabox whoami`", async () => {
		await cliFile("old");
		good = "new";
		const file = join(home, ".config", "instabox", "credentials.json");
		const cli = await fakeCli("whoami", `printf '%s' '${credentials("new")}' > '${file}'`);
		const account = new Account(env({ INSTABOX_CLI: cli }));
		assert.equal(await account.source(), "cli");
		assert.equal((await account.who(context)).login, "ann");
		assert.ok(seen.some(({ auth }) => auth === "Bearer old") && seen.some(({ auth }) => auth === "Bearer new"));
	});

	it("sends the named operations alone, without the credentials in their answers", async () => {
		const account = await signedIn();
		const { ports } = (await account.read("machine.get", { machine: "m_1" }, undefined, context)) as {
			ports?: unknown;
		};
		assert.equal(ports, undefined);
		await refused(account.read("machine.get", {}, undefined, context), "invalid");
		await account.change("machine.update", { machine: "m_1" }, { name: "two" }, undefined, context);
		assert.equal(seen.at(-1)?.line, "PATCH /v1/machines/m_1");
		seen = [];
		await refused(account.change("secret.delete", { org: "o", name: "A" }, undefined, "B", context), "invalid");
		await refused(account.change("machine.exec", { machine: "m_2" }, { cmd: "ls" }, undefined, context), "invalid");
		assert.deepEqual(
			seen.map(({ line }) => line),
			["GET /v1/machines/m_2"],
			"a paused machine is asked about, never told to run",
		);
	});

	it("leaves out what carries a token, and keeps what a person asked for", () => {
		const answer = {
			token: "x",
			tokenUrl: "x",
			command: "ssh x@y",
			secret: "x",
			items: [{ name: "A", token: null }],
		};
		assert.deepEqual(redacted(answer, "machine.ssh"), { items: [{ name: "A", token: null }] });
		assert.deepEqual(redacted({ commands: [{ command: "ls" }] }, "machine.history"), {
			commands: [{ command: "ls" }],
		});
	});

	it("changes nothing of the machine Pi runs on that would cut Pi off", async () => {
		await writeFile(join(home, "MACHINE.md"), "| Machine ID | `m_1` |\n");
		const account = await signedIn();
		for (const body of [{ apply: "restart" }, { maxRunMinutes: 5 }, { networkPolicy: { outbound: "restricted" } }])
			await refused(account.change("machine.update", { machine: "m_1" }, body, undefined, context), "invalid");
		await refused(account.change("machine.restore", { machine: "m_1" }, {}, "m_1", context), "invalid");
		assert.equal(seen.length, 0);
		await account.change("machine.update", { machine: "m_1" }, { name: "pi" }, undefined, context);
		assert.equal(seen.length, 1);
	});

	it("answers every operation the page asks for in the demo", async () => {
		const account = new Account(env());
		const params = { org: "org_demo", machine: "m_demo_checkout_api", webhook: "wh_1", ticket: "t", command: "x" };
		for (const name of READ_NAMES.filter((one) => one !== "snapshot.files"))
			assert.ok(await account.read(name, params, undefined, context), name);
		assert.equal(seen.length, 0);
	});

	it("shows demo data with no sign-in, and calls nobody", async () => {
		const account = new Account(env());
		assert.equal(await account.source(), "demo");
		const [org] = (await account.who(context)).orgs;
		assert.ok((await account.fleet(org!.id, context)).machines.length > 5);
		assert.equal(seen.length, 0);
	});
});

describe("on a Pi", () => {
	let t: TestServer;
	const before = { ...process.env };
	beforeEach(async () => {
		const file = join(home, ".config", "instabox", "credentials.json");
		await mkdir(join(home, ".config", "instabox"), { recursive: true });
		const cli = await fakeCli(
			"login",
			`if [ ! -e '${home}/tried' ]; then touch '${home}/tried'; echo 'instabox: Post "https://x": EOF' >&2; exit 1; fi
echo "To sign in, open https://auth.test/device"
echo "and enter the code: ABCD-1234"
while [ ! -e '${home}/approved' ]; do sleep 0.05; done
printf '%s' '${credentials("ibk_good")}' > '${file}'`,
		);
		Object.assign(process.env, {
			INSTABOX_API_URL: base,
			INSTABOX_CLI: cli,
			XDG_CONFIG_HOME: join(home, ".config"),
		});
		t = await testServer({ plugins: [fileURLToPath(new URL("../../", import.meta.url))] }, context);
	});
	afterEach(async () => {
		await t?.close(context);
		for (const name of ["INSTABOX_API_URL", "INSTABOX_CLI", "XDG_CONFIG_HOME"])
			if (before[name] === undefined) delete process.env[name];
			else process.env[name] = before[name];
	});

	it("signs the owner in with the CLI's code, tries again when the network cut it off, shows no token, and refuses anyone else", async () => {
		const owner = await machineOwner(t, context);
		const ann = await person(t, { name: "Ann" }, context);
		await (await t.client(owner, context)).root(async (ctx) => {
			const account = await ctx.get(Instabox, {});
			assert.equal(account.connection.value.source, "demo");
			await account.signIn({}, ctx);
			await until(() => account.login.value.state === "waiting");
			assert.deepEqual(account.login.value, {
				state: "waiting",
				url: "https://auth.test/device",
				code: "ABCD-1234",
			});
			await writeFile(join(home, "approved"), "");
			await until(() => account.connection.value.source === "cli");
			assert.equal((await account.who({}, ctx)).login, "ann");
			assert.ok(!JSON.stringify([account.connection.value, account.login.value]).includes("ibk_"));
		}, context);
		await (await t.client(ann, context)).root(async (ctx) => {
			await assert.rejects(ctx.get(Instabox, {}));
		}, context);
		assert.equal(instaboxPlugin.name, "yash.instabox-ui");
	});
});

async function until(done: () => boolean): Promise<void> {
	for (const end = Date.now() + 10_000; !done(); await new Promise((next) => setTimeout(next, 20)))
		if (Date.now() > end) throw new Error("it never came");
}
