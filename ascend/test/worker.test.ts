import assert from "node:assert/strict";
import { it } from "node:test";
import {
	type Context,
	BACKGROUND_CONTEXT as context,
	type SessionId,
	sessionOf,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, person, refused, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { withChordHost } from "@earendil-works/pi-roam/v1/worker";
import { AgentTriage, type Listed } from "../agent-triage.ts";
import { MyTriage } from "../contract.ts";
import { triageTools } from "../worker.ts";

it("offers exactly eight main-conversation code-mode triage tools", () => {
	assert.deepEqual(
		triageTools.map((t) => t.name).sort(),
		["group", "groups", "labels", "list", "nest", "pin", "settle", "snooze"].map((name) => `ascend__triage__${name}`),
	);
	assert.ok(triageTools.every((t) => t.scope === "main" && t.direct !== true));
});

async function call(ctx: Context, name: string, args: Record<string, unknown>) {
	const tool = triageTools.find((tool) => tool.name === `ascend__triage__${name}`)!;
	const result = await tool.execute(args as never, {} as never, ctx);
	return result.structuredOutput;
}
async function list(ctx: Context, args: Record<string, unknown> = {}) {
	return ((await call(ctx, "list", args)) as { sessions: Listed[] }).sessions;
}

it("executes the eight tools as the calling worker and checks current access to both sides of every relation", async () => {
	const server = await testServer({ plugins: ["."] }, context);
	try {
		const alice = await owner(server, context);
		const client = await server.client(alice, context);
		const store = await thingsStore(server.host, context);
		const machine = await server.host.root(
			async (root) => (await root.get(OneThing, { kind: ThisDevice.name })).thing.value,
			context,
		);
		assert.ok(machine);
		const make = async (name: string) =>
			sessionOf(
				await store.makeWorkspace(
					{
						kind: SessionWorkspace.name,
						workspace: store.pi,
						name,
						input: {
							model: null,
							...(["Caller", "Implement", "Invisible"].includes(name)
								? { location: { kind: "folder", location: { machine, folder: process.cwd() } } }
								: {}),
						},
						by: { kind: "person", person: alice.person },
					},
					context,
				),
			);
		const from = await make("Caller");
		const child = await make("Implement");
		const parent = await make("Plan");
		const secret = await make("Invisible");
		const viewer = await make("Viewer");
		const side = await make("Side");
		// Keep all accessible sessions beyond the server selection's initial window.
		for (let i = 0; i < 51; i++) await make(`Private ${i}`);
		const worker = await server.client({ kind: "worker", session: from }, context);
		const { SmartWorker } = await import("../agent-triage.ts");
		const { MyPreferences } = await import("@earendil-works/pi-roam/v1/preferences");
		const { Presets } = await import("../../composer/presets.ts");
		const { defaults } = await import("../smart-config.ts");
		const choice = { provider: "test", model: "Boundless/qwen/qwen4-35b-a3b" };
		await client.root(async (root) => {
			const prefs = await root.get(MyPreferences, { key: Presets.name });
			await prefs.set(
				{ version: Presets.version, value: [{ ...choice, alias: "qwen4-bless", thinking: "low" }] },
				root,
			);
			await (await root.get(MyTriage, {})).saveSmart({ json: JSON.stringify({ ...defaults, titles: true }) }, root);
		}, context);
		await worker.root(async (root) => {
			const smart = await root.get(SmartWorker, {});
			const { resolveTitleModel } = await import("../smart-title.server.ts");
			assert.deepEqual(
				await server.host.root((r) => resolveTitleModel(r, alice.person), context, {
					principal: { kind: "person", person: alice.person, name: "Owner" },
				}),
				choice,
			);
			await client.root(async (r) => {
				const ws = await r.get(Workspace, { workspace: from });
				await ws.setName!({ name: "Manual name" }, r);
			}, context);
			await smart.completed({ entry: 1, seed: "Caller", excerpt: "example" }, root);
			await client.root(async (r) => {
				const ws = await r.get(Workspace, { workspace: from });
				const info = ws.info.value;
				assert.ok(info.present && info.name === "Manual name");
				await ws.setName!({ name: "Caller" }, r);
			}, context);
		}, context);
		const ctx = withChordHost(worker, context);
		const party = { kind: "agent", session: from } as const;
		const grant = (session: SessionId, role: "viewer" | "editor" | "none") =>
			client.root(async (root) => {
				const ws = await root.get(Workspace, { workspace: session });
				await ws.setRole!({ party, role }, root);
			}, context);
		await refused(
			client.root((root) => root.get(AgentTriage, {}), context),
			"forbidden",
		);
		await refused(
			worker.root((root) => root.get(MyTriage, {}), context),
			"forbidden",
		);
		const group = await client.root(async (root) => {
			const mine = await root.get(MyTriage, {});
			await mine.set({ session: child, parent: secret }, root);
			await mine.setLabels({ session: child, labels: ["Existing", "drop"] }, root);
			await mine.setBtw({ parent: from, btw: side }, root);
			return (await mine.saveGroup({ name: "Roadmap", color: "blue" }, root)).id;
		}, context);
		for (const id of [parent, child, side]) await grant(id, "editor");
		await grant(viewer, "viewer");
		const initial = await list(ctx);
		assert.deepEqual(await list(ctx, { machine }), initial);
		assert.deepEqual(await list(ctx, { machine: "tHiS Device" }), initial);
		const implement = initial.find((row) => row.session === child)!;
		assert.deepEqual(
			[implement.machine, implement.machineName, implement.folder],
			[machine, "This device", process.cwd()],
		);
		await client.root(async (root) => {
			const ws = await root.get(Workspace, { workspace: child });
			await ws.setRole!({ party, thing: machine, role: "none" }, root);
		}, context);
		const [redacted] = await list(ctx, { search: "Implement" });
		assert.deepEqual([redacted?.machine, redacted?.machineName, redacted?.folder], [null, null, null]);
		assert.deepEqual(await list(ctx, { machine, search: "Implement" }), []);
		await client.root(async (root) => {
			const ws = await root.get(Workspace, { workspace: child });
			await ws.unsetRole!({ party, thing: machine }, root);
		}, context);
		assert.deepEqual(await list(ctx, { parent: secret }), []);
		assert.deepEqual(await call(ctx, "groups", { action: "list" }), {
			groups: [{ id: group, name: "Roadmap", color: "blue" }],
		});
		await refused(call(ctx, "groups", { action: "delete", name: "Roadmap" }), "invalid");
		await refused(call(ctx, "groups", { action: "create", name: "  " }), "invalid");
		await refused(call(ctx, "groups", { action: "create" }), "invalid");
		const created = (await call(ctx, "groups", { action: "create", name: " New ", color: "red" })) as {
			groups: { id: string }[];
		};
		const id = created.groups[0]!.id;
		assert.ok(id && id !== group);
		assert.deepEqual(created, { groups: [{ id, name: "New", color: "red" }] });
		assert.equal(((await call(ctx, "groups", { action: "list" })) as typeof created).groups.length, 2);

		assert.deepEqual(initial.map((row) => row.session).sort(), [from, child, parent, viewer].sort());
		assert.equal(initial.find((row) => row.session === child)?.parent, null);
		assert.ok(!JSON.stringify(initial).includes(secret));
		await refused(call(ctx, "pin", { session: viewer, pinned: true }), "forbidden");
		await refused(call(ctx, "pin", { session: side, pinned: true }), "forbidden");
		await refused(call(ctx, "nest", { session: child, parent: side }), "forbidden");
		await refused(call(ctx, "pin", { session: secret, pinned: true }), "forbidden");
		await refused(call(ctx, "nest", { session: child, parent: viewer }), "forbidden");
		await refused(call(ctx, "nest", { session: child, parent: secret }), "forbidden");
		await refused(call(ctx, "nest", { session: child, parent: child }), "invalid");
		await call(ctx, "nest", { session: child, parent });
		await refused(call(ctx, "nest", { session: parent, parent: child }), "invalid");
		await call(ctx, "pin", { session: child, pinned: true });
		await call(ctx, "settle", { session: child, settled: true });
		const until = Date.now() + 60000;
		await call(ctx, "snooze", { session: child, until });
		await call(ctx, "group", { session: child, group });
		await call(ctx, "labels", { session: child, add: ["#Urgent", "urgent"], remove: ["DROP"] });
		const [found] = await list(ctx, { status: "settled", group, label: "URGENT", search: "IMPLEM" });
		assert.ok(found);
		assert.deepEqual(
			await list(ctx, { group: "rOadmap", parent, sinceMs: found.touchedAt, untilMs: found.touchedAt }),
			[found],
		);
		assert.deepEqual(await list(ctx, { parent: child }), []);
		assert.deepEqual(await list(ctx, { parent, sinceMs: found.touchedAt + 1 }), []);
		assert.deepEqual(await list(ctx, { parent, untilMs: found.touchedAt - 1 }), []);
		assert.deepEqual(await list(ctx, { machine: "unknown" }), []);

		assert.equal(found.snoozed, true);
		assert.deepEqual(found.labels.sort(), ["Existing", "Urgent"]);
		assert.deepEqual(
			[found.session, found.parent, found.groupName, found.pinned, found.settled, found.snoozedUntil],
			[child, parent, "Roadmap", false, true, until],
		);
		assert.deepEqual((await list(ctx, { search: "plan" }))[0]?.children, [child]);
		assert.deepEqual(await list(ctx, { project: secret }), []);
		await refused(
			call(ctx, "labels", { session: child, add: Array.from({ length: 20 }, (_, i) => String(i)) }),
			"invalid",
		);
		await call(ctx, "nest", { session: child, parent: null });
		await call(ctx, "snooze", { session: child, until: null });
		await call(ctx, "settle", { session: child, settled: false });
		await call(ctx, "group", { session: child, group: null });
		await call(ctx, "pin", { session: child, pinned: false });
		const [clean] = await list(ctx, { search: "Implement", status: "idle" });
		assert.deepEqual(
			[clean?.pinned, clean?.parent, clean?.snoozedUntil, clean?.group, clean?.settled],
			[false, null, 0, "", false],
		);
		await call(ctx, "nest", { session: child, parent });
		await grant(child, "none");
		assert.deepEqual((await list(ctx, { search: "Plan" }))[0]?.children, []);
		assert.deepEqual(await list(ctx, { search: "Implement" }), []);
		await refused(call(ctx, "pin", { session: child, pinned: true }), "forbidden");
		const bob = await person(server, { name: "Bob" }, context);
		await client.root(async (root) => {
			const ws = await root.get(Workspace, { workspace: from });
			await ws.setRole!({ party: { kind: "person", person: bob.person }, role: "viewer" }, root);
		}, context);
		await refused(list(ctx), "forbidden");
		await refused(call(ctx, "groups", { action: "list" }), "forbidden");
		await refused(call(ctx, "groups", { action: "create", name: "Leak" }), "forbidden");
		await refused(
			list(withChordHost(await server.client({ kind: "worker", session: sessionOf(store.pi) }, context), context)),
			"forbidden",
		);
		await refused(call(ctx, "settle", { session: parent, settled: true }), "forbidden");
		assert.deepEqual(server.errors, []);
	} finally {
		await server.close(context);
	}
});
