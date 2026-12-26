// Worker facet (`thingTools`) integration test using Pi Roam's `testHarness`:
// Verifies that native Pi sessions can delegate to Antigravity / Mistral Vibe via Code Mode tools
// (`acp__session__start`, `list`, `prompt`, `status`, `stop`).

import assert from "node:assert/strict";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { agentTool, BACKGROUND_CONTEXT as context, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { fauxAssistantMessage, fauxText, fauxToolCall, Things } from "@earendil-works/pi-roam/v1/server";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { AcpProviderKind, AcpSessionKind } from "../contract.ts";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PLUGIN_ROOT = fileURLToPath(new URL("../", import.meta.url));
const MOCK_AGY = path.join(PLUGIN_ROOT, "test", "mock-acp-agent.mjs");

let srv: TestServer;
let harness: TestHarness;
let pi: WorkspaceId;

beforeEach(async () => {
	srv = await testServer({ plugins: [REPO_ROOT, TEST_MODEL_PROVIDER] }, context);
	pi = await srv.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		try {
			return await things.pi({}, ctx);
		} finally {
			things.release();
		}
	}, context);
	harness = await testHarness(srv, { plugins: [REPO_ROOT] }, context);
});

afterEach(async () => {
	await harness.close(context);
	await srv.close(context);
});

describe("acp worker thingTools (Code Mode delegation)", () => {
	it("exposes start, list, prompt, status, and stop behind Code Mode for the owner's Pi session", async () => {
		const alice = await owner(srv, context);
		const client = await srv.client(alice, context);
		const providerId = await client.root(async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			try {
				return (
					await ws.makeThing!(
						{
							kind: AcpProviderKind.name,
							name: "Owner Antigravity",
							input: { harness: "antigravity", binaryPath: MOCK_AGY },
						},
						ctx,
					)
				).thing;
			} finally {
				ws.release();
			}
		}, context);

		const startFn = agentTool(AcpSessionKind.name, "start");
		const listFn = agentTool(AcpSessionKind.name, "list");
		const promptFn = agentTool(AcpSessionKind.name, "prompt");
		const historyFn = agentTool(AcpSessionKind.name, "history");
		const statusFn = agentTool(AcpSessionKind.name, "status");
		const stopFn = agentTool(AcpSessionKind.name, "stop");

		const script = `
			const { session } = await tools.${startFn}({
				name: "Delegated Antigravity",
				providerId: ${JSON.stringify(providerId)},
				folder: ${JSON.stringify(srv.home)},
			});
			const listed = await tools.${listFn}({});
			const prompted = await tools.${promptFn}({ session, text: "delegated from codemode" });
			const st = await tools.${statusFn}({ session });
			const history = await tools.${historyFn}({session: "https://example.invalid/-/acp/" + session + "/" + session + "?app=ascend.app",limit:1});
			const earlier = await tools.${historyFn}({session,before:history.before});
			const stopped = await tools.${stopFn}({ session });
			return { history, earlier, session, count: listed.sessions.length, reply: prompted.lastReply, status: st.status, stopped: stopped.status };
		`;

		harness.respond([
			fauxAssistantMessage([fauxToolCall("codemode", { code: script })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Delegation completed.")]),
		]);

		const settled = await harness.ask("Delegate to Antigravity", context);
		assert.equal(settled.status, "done");

		const results = harness.results();
		assert.equal(results.length, 1);
		assert.equal(results[0]!.isError, false, results[0]!.text);
		const text = results[0]!.text;
		const parsed = JSON.parse(text.slice(text.indexOf("{")));
		assert.equal(parsed.history.turns.length, 1);
		assert.equal(parsed.history.hasEarlier, true);
		assert.equal(parsed.history.turns[0].text, parsed.reply);
		assert.equal("thought" in parsed.history.turns[0], false);
		assert.equal(parsed.earlier.turns.at(-1).text, "delegated from codemode");
		assert.equal(parsed.count, 1);
		assert.match(parsed.reply, /delegated from codemode/);
		assert.equal(parsed.status, "idle");
		assert.equal(parsed.stopped, "idle");
	});
});

it("rechecks a per-thing cross-workspace grant and revocation on every history call", async () => {
	const alice = await owner(srv, context);
	const client = await srv.client(alice, context);
	const { SessionWorkspace } = await import("@earendil-works/pi-roam/v1/sessions");
	const { thing, workspace } = await client.root(async (ctx) => {
		const home = await ctx.get(Workspace, { workspace: pi });
		const { workspace } = await home.makeWorkspace!(
			{ kind: SessionWorkspace.name, name: "Separate", input: { shared: false } },
			ctx,
		);
		home.release();
		const ws = await ctx.get(Workspace, { workspace });
		try {
			const provider = await ws.makeThing!(
				{ kind: AcpProviderKind.name, name: "Mock", input: { harness: "antigravity", binaryPath: MOCK_AGY } },
				ctx,
			);
			const { thing } = await ws.makeThing!(
				{ kind: AcpSessionKind.name, name: "private", input: { providerId: provider.thing, folder: srv.home } },
				ctx,
			);
			return { thing, workspace };
		} finally {
			ws.release();
		}
	}, context);
	const role = async (role: "viewer" | "none") =>
		client.root(async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace });
			try {
				await ws.setRole!({ thing, party: { kind: "agent", session: harness.session }, role }, ctx);
			} finally {
				ws.release();
			}
		}, context);
	async function check(allowed: boolean) {
		const script = `return await tools.${agentTool(AcpSessionKind.name, "history")}({session:"https://example.invalid/-/acp/${thing}/${workspace}?app=ascend.app"})`;
		harness.respond([
			fauxAssistantMessage([fauxToolCall("codemode", { code: script })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Checked")]),
		]);
		await harness.ask("Read link", context);
		const result = harness.results().at(-1)!;
		assert.match(result.text, allowed ? /hasEarlier/ : /unavailable/);
	}
	await check(false);
	await role("viewer");
	await check(true);
	await role("none");
	await check(false);
});
