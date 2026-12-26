import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { callerKeyOf, BACKGROUND_CONTEXT as context, type SessionId, Workspace } from "@earendil-works/pi-roam/v1";
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
import { SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { AcpProviderKind, AcpSessionKind } from "../../acp/contract.ts";
import { Presets } from "../../composer/presets.ts";
import { InstaboxMachineKind } from "../contract.ts";
import { InstaboxController } from "../own.ts";
import { startMockInstaboxApi } from "./mock-instabox-api.mjs";

it("host ACP: denied launch is passive, approved delegation and handoff create distinct private Pi worktrees", async (t) => {
	const api = await startMockInstaboxApi({ initialProvisionState: "suspended" });
	t.after(() => api.close());
	const srv = await testServer({ plugins: [".", TEST_MODEL_PROVIDER] }, context);
	t.after(() => srv.close(context));
	const { pi } = await thingsStore(srv.host, context);
	const alice = await owner(srv, context);
	const model = await testModelProvider(srv, { workspace: pi, by: alice }, context);
	const client = await srv.client(alice, context);
	t.after(() => client.close(context));
	const repo = join(srv.home, "vm-repo");
	await mkdir(repo);
	execFileSync("git", ["init", "-q", repo]);
	execFileSync("git", [
		"-C",
		repo,
		"-c",
		"user.name=Test",
		"-c",
		"user.email=test@example.org",
		"commit",
		"--allow-empty",
		"-qm",
		"base",
	]);
	await client.root(async (ctx) => {
		const ws = await ctx.get(Workspace, { workspace: pi });
		const ctrl = await ctx.get(InstaboxController, {});
		await ctrl.configure(
			{
				apiBaseUrl: api.baseUrl,
				launcherCommand: [process.execPath, join(process.cwd(), "fleet-instabox/test/mock-launcher.mjs")],
				launcherWorkspaceRoot: srv.home,
			},
			ctx,
		);
		const machine = (
			await ws.makeThing!(
				{
					kind: InstaboxMachineKind.name,
					name: "shared",
					input: { mode: "provision", workspaceDir: repo, boundSessionId: "*" },
				},
				ctx,
			)
		).thing;
		const providerId = (
			await ws.makeThing!(
				{
					kind: AcpProviderKind.name,
					name: "mock",
					input: { harness: "antigravity", binaryPath: join(process.cwd(), "acp/test/mock-acp-agent.mjs") },
				},
				ctx,
			)
		).thing;
		const thing = (
			await ws.makeThing!(
				{ kind: AcpSessionKind.name, name: "host ACP", input: { providerId, folder: srv.home } },
				ctx,
			)
		).thing;
		const parent = await ctx.get(AcpSessionKind.contract, { workspace: pi, thing });
		const prefs = await ctx.get(MyPreferences, { key: Presets.name });
		const target = { alias: "mockpi", provider: model, model: "faux-thinking", thinking: "high" as const };
		await prefs.set({ version: Presets.version, value: [target] }, ctx);
		const placement = { mode: "shared" as const, machine, repo };
		for (const allow of [false, true]) {
			const reply = parent.prompt!({ text: "MOCK_DELEGATE mockpi", delegate: true }, ctx);
			let pending = (await parent.proposals!({}, ctx)).pending[0];
			for (let i = 0; !pending && i < 200; i++) {
				await delay(50);
				pending = (await parent.proposals!({}, ctx)).pending[0];
			}
			assert.ok(pending);
			assert.equal(api.counters.resumeCount, 0);
			await parent.decide!({ id: pending.id, allow, target, placement }, ctx);
			assert.match((await reply).transcript.at(-1)!.text, allow ? /handle/ : /Denied/);
		}
		const team = await parent.proposals!({}, ctx);
		assert.equal(team.children.length, 1);
		assert.equal(team.children[0]!.kind, "pi");
		const direct = await parent.handoff!({ target, text: "inspect", placement }, ctx);
		const folders = new Set<string>();
		for (const id of [team.children[0]!.id, direct]) {
			const review = await parent.reviewExisting!({ session: id, text: "follow up" }, ctx);
			assert.equal(review.shared, false);
			const session = id as SessionId;
			const access = await ctx.get(SessionAccess, {
				session,
				callerKey: callerKeyOf({ kind: "person", person: alice.person }),
			});
			const held = await ctx.get(AgentKind.contract, { workspace: session, thing: access.answer.value!.agentThing });
			const location = held.location.value;
			assert.equal(location?.machine, machine);
			assert.ok(location?.folder.startsWith(`${repo}-pi-`));
			folders.add(location.folder);
		}
		assert.equal(folders.size, 2);
		assert.equal(api.counters.resumeCount, 1);
		assert.equal(api.counters.provisionCount, 1);
	}, context);
});
