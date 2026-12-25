import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace } from "@earendil-works/pi-roam/v1";
import {
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { AcpProviderKind, AcpSessionKind } from "../../acp/contract.ts";
import { InstaboxController } from "../../fleet-instabox/own.ts";
import { startMockInstaboxApi } from "../../fleet-instabox/test/mock-instabox-api.mjs";
import { Spaces } from "../spaces.ts";

it("runs two native assignments in separate worktrees on one loopback Fleet VM and suspends it", async (t) => {
	const api = await startMockInstaboxApi({ initialProvisionState: "running" });
	t.after(() => api.close());
	const base = mkdtempSync(join(tmpdir(), "swarm-fleet-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const repo = join(base, "repo");
	mkdirSync(repo);
	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	execFileSync("git", [
		"-C",
		repo,
		"-c",
		"user.name=test",
		"-c",
		"user.email=test@localhost",
		"commit",
		"-qm",
		"base",
		"--allow-empty",
	]);
	const srv = await testServer({ plugins: [".", TEST_MODEL_PROVIDER] }, context);
	t.after(() => srv.close(context));
	const { pi } = await thingsStore(srv.host, context);
	const person = await owner(srv, context);
	const model = await testModelProvider(srv, { workspace: pi, by: person }, context);
	await (await srv.client(person, context)).root(async (ctx) => {
		const ctrl = await ctx.get(InstaboxController, {});
		await ctrl.configure(
			{
				apiBaseUrl: api.baseUrl,
				launcherCommand: [process.execPath, join(process.cwd(), "fleet-instabox/test/mock-launcher.mjs")],
				launcherWorkspaceRoot: base,
			},
			ctx,
		);
		ctrl.release();
		const ws = await ctx.get(Workspace, { workspace: pi });
		const provider = (
			await ws.makeThing!(
				{
					kind: AcpProviderKind.name,
					name: "Mock",
					input: { harness: "antigravity", binaryPath: join(process.cwd(), "acp/test/mock-acp-agent.mjs") },
				},
				ctx,
			)
		).thing;
		ws.release();
		const ref = await ctx.get(AcpProviderKind.contract, { workspace: pi, thing: provider });
		const info = await ref.refreshModels!({}, ctx);
		ref.release();
		const mine = await ctx.get(Spaces, {});
		try {
			const { key: space } = await mine.create(
				{
					name: "VM development",
					workspace: pi,
					goal: "",
					folder: srv.home,
					limit: 5,
					profiles: [
						{
							alias: "agy",
							role: "lead",
							provider: `acp:${provider}`,
							model: info.models[0]!.id,
							levels: ["medium", "high"],
						},
						{ alias: "native", role: "build", provider: model, model: "faux-thinking", levels: ["high"] },
					],
				},
				ctx,
			);
			const data = await mine.board.watch(ctx);
			try {
				const read = () => mine.board.value.spaces.find((s) => s.key === space)!;
				const args = { space, objective: "PLAN_VM", max: 2, development: true };
				await assert.rejects(mine.round(args, ctx));
				assert.equal(api.counters.provisionCount, 0);
				await mine.authorize(
					{ space, lead: space, scope: { jobs: 2, minutes: 10, vm: { boxes: 1, repo, snapshot: "snap_test" } } },
					ctx,
				);
				const grant = read().permit!.id;
				await mine.round({ ...args, grant }, ctx);
				const result = read();
				const lead = await ctx.get(AcpSessionKind.contract, {
					workspace: pi,
					thing: result.threads.find((t) => t.role === "lead")!.target as typeof provider,
				});
				assert.equal(lead.session!.value.thoughtLevel, "high");
				lead.release();
				assert.equal(result.permit!.remaining, 0);
				assert.equal(result.last?.status, "complete");
				assert.equal(result.boxes?.length, 1);
				const workers = result.threads.filter((t) => t.role === "build");
				assert.equal(workers.length, 2);
				assert.notEqual(workers[0]?.worktree, workers[1]?.worktree);
				for (const w of workers) {
					assert.equal(w.box, result.boxes![0]!.thing);
					assert.ok(existsSync(join(w.worktree!, ".git")));
				}
				assert.equal(api.counters.provisionCount, 1);
				assert.equal(api.counters.suspendCount, 1);
				assert.equal(api.counters.deleteCount, 0);
				await assert.rejects(mine.round({ ...args, grant }, ctx));
				await mine.revoke({ space }, ctx);
				assert.equal(read().permit, undefined);
			} finally {
				await data.stop();
			}
		} finally {
			mine.release();
		}
	}, context);
});
