import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace } from "@earendil-works/pi-roam/v1";
import {
	builtInPlugin,
	owner,
	person,
	refused,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, type ToolHooks, withChordHost } from "@earendil-works/pi-roam/v1/worker";
import { leadingEmoji } from "../leading-emoji.ts";
import { readPull } from "../pulls.server.ts";
import { dueAt, pullOf, pullsNamed, pullsRun } from "../pulls.ts";
import { PullList, PullRecorder } from "../pulls-contract.ts";
import { pullHooks } from "../worker.ts";

const url = "https://github.com/example-org/project.test/pull/142";
it("recognizes exact GitHub links, deduplicating markdown and dropping noncanonical targets", () => {
	assert.deepEqual(pullsNamed(`See [this](${url}) and ${url}#discussion_r2.`), [url]);
	for (const bad of [
		`${url};id`,
		`${url}$()`,
		`${url}/files`,
		`${url}abc`,
		url.replace("https", "http"),
		url.replace(".com", ".com.evil"),
		url.replace("142", "0"),
		url.replace("project.test", ".."),
		`x${url}`,
	]) {
		assert.equal(pullOf(bad), undefined, bad);
		assert.deepEqual(pullsNamed(bad), [], bad);
	}
});
it("accepts only successful PR operations' URL sources, never mixed shell output or read-only listings", () => {
	for (const action of [
		"create",
		"edit",
		"ready",
		"merge",
		"close",
		"reopen",
		"checkout",
		"review",
		"comment",
		"update-branch",
	]) {
		assert.deepEqual(pullsRun(`gh pr ${action}`, url), [url]);
		assert.deepEqual(pullsRun(`gh pr ${action} "${url}"`, ""), [url]);
	}
	assert.deepEqual(pullsRun(`gh pr create --title 'A & B' --body "Related: ${url}9"`, url), [url]);
	assert.deepEqual(pullsRun("gh pr merge 142 -R example-org/project.test --squash", ""), [url]);
	assert.deepEqual(pullsRun("cd repo && gh --repo example-org/project.test pr merge 142 --squash", ""), [url]);
	for (const script of [
		"gh pr list",
		"gh pr status",
		"gh pr view",
		"gh api",
		"gh search prs",
		"gh pr create; gh pr list",
		"echo gh pr create",
		"gh pr edit $(whoami)",
		"gh pr create\ngh pr view",
		"gh pr merge | cat",
	]) {
		assert.deepEqual(pullsRun(`${script} ${url}`, url), [], script);
	}
});
it("never polls merged PRs and backs off closed and failed lookups", () => {
	for (const [state, ms] of [
		["MERGED", Infinity],
		["OPEN", 300000],
		["", 300000],
		["CLOSED", 3600000],
	] as const)
		assert.equal(dueAt({ state, checkedAt: 200 }), ms + 200);
	assert.equal(dueAt({ state: "OPEN", checkedAt: 0 }), 0);
});
it("passes only a validated URL to gh and tolerates no CLI, bad credentials or malformed output", async () => {
	const calls: string[][] = [];
	assert.equal(
		await readPull(`${url};id`, async (args) => {
			calls.push(args);
			return "";
		}),
		undefined,
	);
	assert.equal(calls.length, 0);
	assert.equal(
		await readPull(url, async () => {
			throw new Error("missing gh");
		}),
		undefined,
	);
	assert.equal(await readPull(url, async () => "{"), undefined);
	const data = { state: "OPEN", title: "Review", isDraft: true };
	const result = await readPull(url, async (args) => {
		calls.push(args);
		return JSON.stringify(data);
	});
	assert.deepEqual(result, data);
	assert.deepEqual(calls, [
		["auth", "status", "--hostname", "github.com"],
		["pr", "view", url, "--json", "state,isDraft,title"],
	]);
});
it("splits complete leading flag, ZWJ, keycap and variation-selector graphemes only", () => {
	for (const badge of ["🚀", "🇮🇳", "👩🏽‍💻", "🛍️", "1️⃣"])
		assert.deepEqual(leadingEmoji(`${badge}  prod-box`), { badge, label: "prod-box" });
	for (const label of ["", "proj 🚀", "1st", "plain"])
		assert.deepEqual(leadingEmoji(label), { badge: undefined, label });
});
it("records real harness user input, limits each worker to its own ten links and checks current session grants", async () => {
	const server = await testServer({ plugins: [".", TEST_MODEL_PROVIDER] }, context);
	const h = await testHarness(
		server,
		{ plugins: [".", builtInPlugin("environments"), builtInPlugin("mentions"), builtInPlugin("providers")] },
		context,
	);
	try {
		const alice = await owner(server, context);
		const client = await server.client(alice, context);
		const bob = await person(server, { name: "Bob" }, context);
		const other = await server.client(bob, context);
		const session = h.session;
		h.respond([fauxAssistantMessage("ok")]);
		assert.equal((await h.ask(`Check ${url}`, context)).status, "done");
		const list = () =>
			client.root(
				async (ctx) => (await (await ctx.get(PullList, {})).list({ sessions: [session] }, ctx)).rows,
				context,
			);
		assert.deepEqual(
			(await list()).map((row) => row.url),
			[url],
		);
		const after = (pullHooks[1]!.handlers as ToolHooks).afterTool;
		const hook = (command: string, output: string, isError = false) =>
			after(
				{ name: "bash", arguments: { command } } as never,
				{ structuredOutput: { output }, isError },
				{} as never,
				withChordHost(h.host, context),
			);
		await hook("gh pr create", `${url}1`, true);
		await hook("gh pr list", `${url}2`);
		await hook("gh pr create", `${url}3`);
		assert.deepEqual(
			(await list()).map((row) => row.number),
			[1423, 142],
		);
		await refused(
			client.root((ctx) => ctx.get(PullRecorder, {}), context),
			"forbidden",
		);
		await refused(
			h.host.root((ctx) => ctx.get(PullList, {}), context),
			"forbidden",
		);
		await h.host.root(async (ctx) => {
			const recorder = await ctx.get(PullRecorder, {});
			await refused(recorder.record({ urls: [`${url};id`], changed: false }, ctx), "invalid");
			await recorder.record({ urls: Array.from({ length: 10 }, (_, i) => url + i), changed: true }, ctx);
		}, context);
		const rows = await list();
		assert.equal(rows.length, 10);
		assert.equal(
			rows.some((row) => row.url === url),
			false,
		);
		const read = () =>
			other.root(
				async (ctx) => (await (await ctx.get(PullList, {})).list({ sessions: [session] }, ctx)).rows,
				context,
			);
		assert.deepEqual(await read(), []);
		const grant = (role: "viewer" | "none") =>
			client.root(
				async (ctx) =>
					(await ctx.get(Workspace, { workspace: session })).setRole!(
						{ party: { kind: "person", person: bob.person }, role },
						ctx,
					),
				context,
			);
		await grant("viewer");
		assert.equal((await read()).length, 10);
		await refused(
			other.root(async (ctx) => (await ctx.get(PullList, {})).refresh({ session, url: `${url}1` }, ctx), context),
			"forbidden",
		);
		await grant("none");
		assert.deepEqual(await read(), []);
		assert.deepEqual(server.errors, []);
		assert.deepEqual(h.errors, []);
	} finally {
		await h.close(context);
		await server.close(context);
	}
});
