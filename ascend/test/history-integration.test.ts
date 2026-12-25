import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf, uuidv7, Workspace } from "@earendil-works/pi-roam/v1";
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner,
	person,
	refused,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { AcpProviderKind, type AcpSessionId, AcpSessionKind } from "../../acp/contract.ts";
import { Presets } from "../../composer/presets.ts";
import { SmartEngine } from "../agent-triage.ts";
import { MyTriage } from "../contract.ts";
import { createHistory } from "../history.server.ts";
import { defaults } from "../smart-config.ts";
import { TITLE_MODEL } from "../smart-title.ts";
import { TriageStore } from "../triage.server.ts";

it("previews a private Pi conversation without mutating it or exposing provider calls to people", async () => {
	const server = await testServer({ plugins: [".", TEST_MODEL_PROVIDER] }, context);

	try {
		const alice = await owner(server, context);
		const client = await server.client(alice, context);
		const store = await thingsStore(server.host, context);
		const provider = await testModelProvider(
			server,
			{ workspace: store.pi, by: alice, script: ["Review the form."] },
			context,
		);
		const session = sessionOf(
			await store.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					workspace: store.pi,
					name: "My custom title",
					input: { model: { provider, model: "faux-1", thinking: "off" } },
					by: { kind: "person", person: alice.person },
				},
				context,
			),
		);
		await client.root(async (ctx) => {
			const mine = await ctx.get(MyTriage, {});
			await mine.saveSmart({ json: JSON.stringify({ ...defaults, engine: session, labels: true }) }, ctx);
			await mine.setLabels({ session, labels: ["custom"] }, ctx);
			const ws = await ctx.get(Workspace, { workspace: session });
			await ws.setName!({ name: "My custom title" }, ctx);
		}, context);
		await client.root(async (ctx) => {
			const conv = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN });
			await conv.submit!({ parts: ["Check the UI"], whenBusy: "followUp", requestId: uuidv7() }, ctx);
			for (let i = 0; i < 100; i++) {
				const entries = await conv.entries!({ order: "ascending", limit: 30 }, ctx);
				if (JSON.stringify(entries).includes("Review the form.")) break;
				await new Promise((r) => setTimeout(r, 100));
			}
		}, context);
		const args = { id: session, acp: false, titles: true, labels: true, engine: session };
		await refused(
			client.root((ctx) => ctx.get(SmartEngine, { session }), context),
			"forbidden",
		);
		await client.root(async (ctx) => {
			const mine = await ctx.get(MyTriage, {});
			const preview = await mine.previewSmart(args, ctx);
			assert.equal(preview.name, "My custom title");
			assert.equal(preview.title, "");
			assert.equal(preview.token, "");
			assert.deepEqual(preview.labels, ["custom"]);
			assert.match(preview.note, /Jev unavailable/);
			await refused(mine.applyPreview({ token: "invalid" }, ctx), "invalid");
		}, context);
		await client.root(async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: store.pi });
			const providerId = (
				await ws.makeThing!(
					{
						kind: AcpProviderKind.name,
						name: "Test ACP",
						input: {
							harness: "antigravity",
							binaryPath: fileURLToPath(new URL("../../acp/test/mock-acp-agent.mjs", import.meta.url)),
						},
					},
					ctx,
				)
			).thing;
			const provider = await ctx.get(AcpProviderKind.contract, { workspace: store.pi, thing: providerId });
			await provider.refreshModels!({}, ctx);
			const firstRequest = "Organize releases and prepare the launch plan for all our product teams.";
			const defaultName = firstRequest.slice(0, 64).trimEnd();
			const id = (
				await ws.makeThing!(
					{ kind: AcpSessionKind.name, name: defaultName, input: { providerId, folder: server.home } },
					ctx,
				)
			).thing as AcpSessionId;
			const chat = await ctx.get(AcpSessionKind.contract, { workspace: store.pi, thing: id });
			await chat.prompt!({ text: firstRequest }, ctx);
			const mine = await ctx.get(MyTriage, {});
			const preview = await mine.previewSmart({ ...args, acp: true, id }, ctx);
			assert.equal(preview.name, defaultName);
			assert.match(preview.note, /qwen4-bless/);
			assert.match(preview.note, /Jev unavailable/);
			assert.equal(preview.token, "");
			const prefs = await ctx.get(MyPreferences, { key: Presets.name });
			await prefs.set(
				{
					version: Presets.version,
					value: [{ alias: "qwen4-bless", provider: "example", model: TITLE_MODEL, thinking: "off" }],
				},
				ctx,
			);
			const runtime = (await server.host.registry(ServerRuntime, context)).value;
			const history = createHistory(runtime, alice.person, async (_root, engine, input) => {
				assert.equal(engine, session);
				assert.ok(input.rules || input.choice);
				if (input.rules)
					assert.match(input.labelContext ?? "", /^Title: .+\nLatest Q: (Check the UI|Organize releases)/);
				return {
					ready: true,
					labels: ["Design", "Planning", "unexpected"],
					...(input.choice ? { title: input.rules ? "Organize releases" : "Updated release plan" } : {}),
				};
			});
			const first = await history.previewSmart(args, context);
			assert.ok(first.token);
			assert.equal(first.title, "");
			assert.deepEqual(first.labels, ["custom", "Design", "Planning"]);
			await mine.setLabels({ session, labels: ["custom", "added"] }, ctx);
			await refused(history.applyPreview({ token: first.token }, context), "invalid");
			const next = await history.previewSmart({ ...args, acp: true, id }, context);
			assert.equal(next.title, "Organize releases");
			assert.ok(next.token);
			const before = await mine.previewSmart({ ...args, acp: true, id, titles: false, labels: false }, ctx);
			assert.deepEqual(before.labels, []);
			assert.equal(before.name, defaultName);
			await history.applyPreview({ token: next.token }, context);
			await refused(history.applyPreview({ token: next.token }, context), "invalid");
			const after = await mine.previewSmart({ ...args, acp: true, id, titles: false, labels: false }, ctx);
			assert.equal(after.name, "Organize releases");
			const preserved = await history.previewSmart({ ...args, acp: true, id, labels: false }, context);
			assert.equal(preserved.token, "");
			const override = await history.previewSmart(
				{ ...args, acp: true, id, labels: false, includeAcpNames: true },
				context,
			);
			assert.ok(override.token);
			await history.applyPreview({ token: override.token }, context);
			const protectedPi = await history.previewSmart({ ...args, labels: false, includeAcpNames: true }, context);
			assert.equal(protectedPi.token, "");
			assert.deepEqual(after.labels, ["Design", "Planning"]);
		}, context);
		const bob = await person(server, { name: "Bob" }, context);
		await refused(
			(await server.client(bob, context)).root(
				async (ctx) => (await ctx.get(MyTriage, {})).previewSmart(args, ctx),
				context,
			),
			"forbidden",
		);
		await server.host.root(async (root) => {
			const info = await (await root.get(TriageStore, {})).inspectSmart({ session, person: alice.person }, root);
			assert.ok(info.last > 0);
		}, context);
	} finally {
		await server.close(context);
	}
});

it("creates a private local processing session from the owner-selected provider on save", async () => {
	const server = await testServer({ plugins: [".", TEST_MODEL_PROVIDER] }, context);
	try {
		const { provision } = await import("../provision.server.ts");
		const alice = await owner(server, context);
		const store = await thingsStore(server.host, context);
		const provider = await testModelProvider(server, { workspace: store.pi, by: alice, script: ["Ready"] }, context);
		const runtime = (await server.host.registry(ServerRuntime, context)).value;
		const session = await server.host.root(
			(root) => provision(runtime, alice.person, root, async () => ({ provider, model: "faux-1" })),
			context,
		);
		await (await server.client(alice, context)).root(async (ctx) => {
			const info = (await ctx.get(Workspace, { workspace: session })).info.value;
			assert.ok(info.present && info.private && info.name === "Smart titles & labels");
			const conv = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN });
			for (let i = 0; i < 100; i++) {
				const entries = await conv.entries!({ order: "ascending", limit: 30 }, ctx);
				if (JSON.stringify(entries).includes('"text":"Ready"')) return;
				await new Promise((r) => setTimeout(r, 100));
			}
			assert.fail("No startup answer");
		}, context);
	} finally {
		await server.close(context);
	}
});

it("runs Pi automation on the replying worker without provisioning another session", async () => {
	const server = await testServer({ plugins: [".", TEST_MODEL_PROVIDER], idleMs: 60000 }, context);
	try {
		const alice = await owner(server, context);
		const client = await server.client(alice, context);
		const store = await thingsStore(server.host, context);
		const provider = await testModelProvider(server, { workspace: store.pi, by: alice, script: ["Done."] }, context);
		const session = sessionOf(
			await store.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					workspace: store.pi,
					name: "Test reply",
					input: { model: { provider, model: "faux-1", thinking: "off" } },
					by: { kind: "person", person: alice.person },
				},
				context,
			),
		);
		await client.root(async (ctx) => {
			const mine = await ctx.get(MyTriage, {});
			await mine.saveSmart({ json: JSON.stringify({ ...defaults, labels: true }), provision: false }, ctx);
			const conv = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN });
			await conv.submit!({ parts: ["Test reply"], whenBusy: "followUp", requestId: uuidv7() }, ctx);
		}, context);
		await server.host.root(async (root) => {
			const triage = await root.get(TriageStore, {});
			for (let i = 0; i < 100; i++) {
				const state = await triage.inspectSmart({ person: alice.person, session }, root);
				if (state.last >= 0) {
					assert.ok(!JSON.parse(state.json).engine);
					const engine = await root.get(SmartEngine, { session });
					assert.equal((await engine.infer({ excerpt: "probe" }, root)).ready, true);
					assert.deepEqual(Object.keys(await server.workers(context)), [session]);
					return;
				}
				await new Promise((r) => setTimeout(r, 100));
			}
			assert.fail("The first completed reply never reached automation");
		}, context);
	} finally {
		await server.close(context);
	}
});
