import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace } from "@earendil-works/pi-roam/v1";
import {
	owner,
	person,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { AcpProviderKind, AcpSessionKind } from "../../acp/contract.ts";
import { Spaces } from "../spaces.ts";

it("isolates boards and creates real independent native and mock ACP threads, preserving archives", async () => {
	const srv = await testServer({ plugins: [".", TEST_MODEL_PROVIDER] }, context);
	try {
		const { pi } = await thingsStore(srv.host, context);
		const alice = await owner(srv, context);
		const other = await person(srv, { name: "B", in: [pi], role: "editor" }, context);
		const model = await testModelProvider(srv, { workspace: pi, by: alice }, context);
		const client = await srv.client(alice, context);
		const bob = await srv.client(other, context);
		await client.root(async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			const provider = (
				await ws.makeThing!(
					{
						kind: AcpProviderKind.name,
						name: "Vibe",
						input: { harness: "mistral-vibe", binaryPath: join(process.cwd(), "acp/test/mock-vibe-agent.mjs") },
					},
					ctx,
				)
			).thing;
			ws.release();
			const pr = await ctx.get(AcpProviderKind.contract, { workspace: pi, thing: provider });
			const info = await pr.refreshModels!({}, ctx);
			pr.release();
			const mine = await ctx.get(Spaces, {});
			try {
				const { key } = await mine.create(
					{
						name: "Example",
						goal: "Test",
						workspace: pi,
						folder: srv.home,
						limit: 2,
						profiles: [
							{ role: "lead", alias: "pi", provider: model, model: "faux-thinking", levels: ["high"] },
							{
								role: "build",
								alias: "vibe",
								provider: `acp:${provider}`,
								model: info.models[0]!.id,
								levels: ["high"],
							},
						],
					},
					ctx,
				);
				const task = {
					space: key,
					title: "Implementation",
					text: "swarm test",
					alias: "vibe",
					role: "build" as const,
					complex: false,
				};
				await assert.rejects(mine.dispatch({ ...task, alias: "pi" }, ctx));
				const { key: thread } = await mine.dispatch(task, ctx);
				await mine.archive({ space: key, thread, archived: true }, ctx);
				const data = await mine.board.watch(ctx);
				const rows = data.value.spaces[0]!.threads;
				await data.stop();
				assert.equal(rows.length, 2);
				assert.equal(rows[0]!.archived, true);
				assert.equal(rows[1]!.kind, "pi");
				const acp = await ctx.get(AcpSessionKind.contract, {
					workspace: pi,
					thing: rows[0]!.target as typeof provider,
				});
				assert.match(acp.session!.value.transcript.at(-1)!.text, /thought=high.*swarm test/);
				acp.release();
				const profile = { provider: `acp:${provider}`, model: info.models[0]!.id, levels: ["high" as const] };
				const roundSpace = await mine.create(
					{
						name: "Team",
						goal: "Analysis only",
						workspace: pi,
						folder: srv.home,
						limit: 2,
						profiles: [
							{ ...profile, role: "lead", alias: "leader" },
							{ ...profile, role: "build", alias: "builder" },
							{ role: "review", alias: "native", provider: model, model: "faux-thinking", levels: ["high"] },
						],
					},
					ctx,
				);
				const round = { space: roundSpace.key, objective: "PLAN_TWO", max: 2 };
				await assert.rejects(mine.round({ ...round, max: 1 }, ctx));
				await mine.round(round, ctx);
				const after = await mine.board.watch(ctx);
				const swarm = after.value.spaces.find((s) => s.key === round.space)!;
				await after.stop();
				assert.equal(swarm.threads.length, 3);
				assert.ok(swarm.threads.every((t) => t.phase === "idle"));
				const leader = await ctx.get(AcpSessionKind.contract, {
					workspace: pi,
					thing: swarm.threads.find((t) => t.role === "lead")!.target as typeof provider,
				});
				const summary = leader.session!.value.transcript.at(-1)!.text ?? "";
				leader.release();
				assert.match(summary, /Swarm round/);
				assert.match(summary, /builder/);
				assert.match(summary, /native/);

				const auth = { space: round.space, lead: round.space, scope: { minutes: 30, jobs: 6 } };
				await mine.authorize(auth, ctx);
				const held = await mine.board.watch(ctx);
				try {
					const state = () => mine.board.value.spaces.find((s) => s.key === round.space)!;
					const grant = state().permit!.id;
					await assert.rejects(mine.round(round, ctx));
					await mine.round({ ...round, grant }, ctx);
					assert.equal(state().permit?.remaining, 4);
					await mine.replaceLead(
						{ space: round.space, lead: auth.lead, profile: { ...profile, alias: "new", role: "lead" } },
						ctx,
					);
					assert.equal(state().former?.[0]?.target, swarm.threads.find((t) => t.role === "lead")!.target);
					assert.equal(state().permit, undefined);
					await assert.rejects(mine.authorize(auth, ctx));
					await assert.rejects(mine.round({ ...round, grant }, ctx));
				} finally {
					await held.stop();
				}
				// A waiting turn must occupy a slot even if another client tries to dispatch.
				const single = await mine.create(
					{
						name: "Single",
						workspace: pi,
						folder: srv.home,
						goal: "",
						limit: 1,
						profiles: [
							{ ...profile, role: "lead", alias: "leader" },
							{ ...profile, role: "build", alias: "vibe" },
						],
					},
					ctx,
				);
				const locked = { ...task, space: single.key, text: "ASK_PERMISSION" };
				const pending = mine.dispatch(locked, ctx).catch(() => undefined);
				const live = await mine.board.watch(ctx);
				try {
					let busy: (typeof rows)[number] | undefined;
					for (let n = 0; n < 100; n++) {
						busy = mine.board.value.spaces
							.find((s) => s.key === single.key)
							?.threads.find((t) => t.role === "build" && t.target);
						if (busy) break;
						await new Promise((resolve) => setTimeout(resolve, 50));
					}
					assert.ok(busy);
					const target = await ctx.get(AcpSessionKind.contract, {
						workspace: pi,
						thing: busy.target as typeof provider,
					});
					try {
						const watch = await target.session!.watch(ctx);
						try {
							for (let n = 0; n < 100 && !target.session!.value.pendingPermission; n++)
								await new Promise((resolve) => setTimeout(resolve, 50));
							assert.ok(target.session!.value.pendingPermission);
							await assert.rejects(mine.dispatch({ ...locked, text: "should not run" }, ctx));
							await assert.rejects(mine.archive({ space: single.key, thread: busy.key, archived: true }, ctx));
							await mine.stop({ space: single.key, thread: busy.key }, ctx);
							await pending;
						} finally {
							await watch.stop();
						}
					} finally {
						target.release();
					}
				} finally {
					await live.stop();
				}
				await bob.root(async (c) => {
					const api = await c.get(Spaces, {});
					try {
						const view = await api.board.watch(c);
						assert.equal(view.value.spaces.length, 0);
						await view.stop();
						await assert.rejects(api.revoke({ space: key }, c));
						await assert.rejects(api.dispatch(task, c));
						await assert.rejects(api.stop({ space: key, thread }, c));
					} finally {
						api.release();
					}
				}, context);
			} finally {
				mine.release();
			}
		}, context);
	} finally {
		await srv.close(context);
	}
});
