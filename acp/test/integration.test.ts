import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
	BACKGROUND_CONTEXT as context,
	Request,
	RequestInbox,
	sessionOf,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
import { AgentConversation, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner,
	person,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { type Preset, Presets } from "../../composer/presets.ts";
import { AcpProviderKind, AcpSessionKind } from "../contract.ts";

async function waitFor<T>(read: () => Promise<T | undefined>) {
	for (let i = 0; i < 80; i++) {
		const v = await read();
		if (v) return v;
		await delay(50);
	}
	throw new Error("No live request arrived");
}
it("checks Inbox authority and single-use approval before creating mock Pi and ACP children", async () => {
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
						name: "Test",
						input: { harness: "antigravity", binaryPath: join(process.cwd(), "acp/test/mock-acp-agent.mjs") },
					},
					ctx,
				)
			).thing;
			const pr = await ctx.get(AcpProviderKind.contract, { workspace: pi, thing: provider });
			const info = await pr.refreshModels!({}, ctx);
			pr.release();
			const prefs = await ctx.get(MyPreferences, { key: Presets.name });
			const targets: Preset[] = [
				{ alias: "mockpi", provider: model, model: "faux-thinking", thinking: "high" },
				{ alias: "mockacp", provider: `acp:${provider}`, model: info.models[0]!.id, thinking: "off" },
			];
			await prefs.set(
				{
					version: Presets.version,
					value: targets,
				},
				ctx,
			);
			prefs.release();
			const thing = (
				await ws.makeThing!(
					{ kind: AcpSessionKind.name, name: "Test ACP", input: { providerId: provider, folder: srv.home } },
					ctx,
				)
			).thing;
			ws.release();
			const parent = await ctx.get(AcpSessionKind.contract, { workspace: pi, thing });
			try {
				const githubToken = `github_pat_${"x".repeat(40)}`;
				const scoped = await parent.prompt!({ text: "CHECK_GH_TURN", githubToken }, ctx);
				assert.match(scoped.transcript.at(-1)!.text, /GH=present/);
				assert.ok(!JSON.stringify(scoped).includes(githubToken));
				const unscoped = await parent.prompt!({ text: "CHECK_GH_TURN" }, ctx);
				assert.match(unscoped.transcript.at(-1)!.text, /GH=absent/);
				const interrupted = parent.prompt!({ text: "HANG_FOR_CANCEL", githubToken }, ctx);
				const live = await parent.session!.watch(ctx);
				try {
					await waitFor(async () => parent.session!.value.pendingPermission ?? undefined);
					await parent.cancel!({}, ctx);
					await interrupted;
				} finally {
					await live.stop();
				}
				const afterCancel = await parent.prompt!({ text: "CHECK_GH_TURN" }, ctx);
				assert.match(afterCancel.transcript.at(-1)!.text, /GH=absent/);
				const echo = await parent.prompt!({ text: "CHECK_GH_ECHO", githubToken }, ctx);
				assert.ok(!JSON.stringify(echo).includes(githubToken));
				assert.match(echo.transcript.at(-1)!.text, /REDACTED/);
				const watch = await parent.session!.watch(ctx);
				try {
					assert.ok(!JSON.stringify(parent.session!.value).includes(githubToken));
				} finally {
					await watch.stop();
				}
				await assert.rejects(parent.prompt!({ text: "bad", githubToken: "bad" }, ctx));
				await assert.rejects(parent.prompt!({ text: githubToken, githubToken }, ctx));
				await assert.rejects(parent.prompt!({ text: "bad", githubToken, delegate: true }, ctx));
				await assert.rejects(parent.handoff!({ text: "bad", target: targets[1]! }, ctx));
				await assert.rejects(parent.handoff!({ text: "bad", target: { ...targets[0]!, thinking: "off" } }, ctx));
				await bob.root(async (c) => {
					const peer = await c.get(AcpSessionKind.contract, { workspace: pi, thing });
					try {
						await assert.rejects(peer.handoff!({ text: "bad", target: targets[0]! }, c));
						await assert.rejects(peer.prompt!({ text: "bad", githubToken }, c));
					} finally {
						peer.release();
					}
				}, context);
				await assert.rejects(parent.handoff!({ target: targets[0]!, text: "bad", folder: "/not-reviewed" }, ctx));
				const inFolder = await parent.handoff!({ target: targets[0]!, text: "work here", folder: srv.home }, ctx);
				assert.match(inFolder, /^[0-9a-f-]{36}$/);
				const direct = await parent.handoff!({ target: targets[0]!, text: "reviewed text" }, ctx);
				assert.match(direct, /^[0-9a-f-]{36}$/);
				const report = { session: direct, text: "  Exact reviewed message\nsecond line  " };
				await assert.rejects(parent.reviewExisting!({ ...report, session: thing }, ctx));
				await assert.rejects(parent.reviewExisting!({ ...report, text: "   " }, ctx));
				const review = await parent.reviewExisting!(report, ctx);
				assert.equal(review.shared, false);
				assert.equal(review.session, direct);
				const send = { ...report, requestId: review.requestId };
				await srv.host.root(
					async (c) => {
						const unsigned = await c.get(AcpSessionKind.contract, { workspace: pi, thing });
						try {
							await assert.rejects(unsigned.reviewExisting!(report, c));
							await assert.rejects(unsigned.sendExisting!(send, c));
						} finally {
							unsigned.release();
						}
					},
					context,
					{ principal: alice },
				);
				await bob.root(async (c) => {
					const peer = await c.get(AcpSessionKind.contract, { workspace: pi, thing });
					try {
						await assert.rejects(peer.reviewExisting!(report, c));
						await assert.rejects(peer.sendExisting!(send, c));
					} finally {
						peer.release();
					}
				}, context);
				for (const changed of [{ text: report.text.trim() }, { session: inFolder }, { requestId: direct }]) {
					assert.equal((await parent.sendExisting!({ ...send, ...changed }, ctx)).status, "denied");
				}
				const session = sessionOf(direct as WorkspaceId);
				const conv = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN });
				try {
					const matches = async () =>
						(await conv.entries!({ order: "ascending", limit: 50 }, ctx)).items.filter((item) =>
							JSON.stringify(item).includes(JSON.stringify(report.text).slice(1, -1)),
						);
					assert.equal((await matches()).length, 0);
					const receipt = await parent.sendExisting!(send, ctx);
					assert.deepEqual(receipt, { requestId: review.requestId, status: "accepted" });
					assert.deepEqual(await parent.sendExisting!(send, ctx), receipt);
					const delivered = await waitFor(async () => {
						const rows = await matches();
						return rows.length ? rows : undefined;
					});
					assert.equal(delivered.length, 1);
					assert.equal(inputAuthor(delivered[0] as { kind: string })?.kind, "person");
				} finally {
					conv.release();
				}
				const staleReview = await parent.reviewExisting!(report, ctx);
				const destination = await ctx.get(Workspace, { workspace: session });
				try {
					await destination.setPrivate!({ private: false }, ctx);
					const shared = await parent.reviewExisting!(report, ctx);
					assert.equal(shared.shared, true);
				} finally {
					destination.release();
				}
				assert.equal(
					(await parent.sendExisting!({ ...report, requestId: staleReview.requestId }, ctx)).status,
					"denied",
				);
				assert.equal((await parent.proposals!({}, ctx)).children.length, 0);
				const turn = parent.prompt!({ text: "ASK_PERMISSION" }, ctx);
				const inbox = await ctx.get(RequestInbox, {});
				const row = await waitFor(async () =>
					(await inbox.actionablePage({ limit: 10 }, ctx)).rows.find(
						(r) => r.type === "acp.approval" && r.description.includes("Run git status"),
					),
				);
				inbox.release();
				await bob.root(async (c) => {
					const denied = await c.get(RequestInbox, {});
					assert.equal(
						(await denied.actionablePage({ limit: 10 }, c)).rows.some((r) => r.request === row.request),
						false,
					);
					denied.release();
				}, context);
				const req = await ctx.get(Request, { request: row.request });
				await req.answer!({ answer: { action: "selected", optionId: "allow_once" } }, ctx);
				req.release();
				assert.match((await turn).transcript.at(-1)!.text, /PERM=selected:allow_once/);
				for (const preset of ["deny", "mockacp", "mockpi"]) {
					const reply = parent.prompt!({ text: `MOCK_DELEGATE ${preset}`, delegate: true }, ctx);
					const p = await waitFor(async () => (await parent.proposals!({}, ctx)).pending[0]);
					assert.equal(p.preset, preset);
					await parent.decide!(
						{ id: p.id, allow: preset !== "deny", target: targets.find((t) => t.alias === preset) },
						ctx,
					);
					await assert.rejects(parent.decide!({ id: p.id, allow: true }, ctx));
					assert.match((await reply).transcript.at(-1)!.text, preset === "deny" ? /Denied by user/ : /handle/);
				}
				const refused = parent.prompt!({ text: "MOCK_DELEGATE mockpi", delegate: true }, ctx);
				const stale = await waitFor(async () => (await parent.proposals!({}, ctx)).pending[0]);
				await assert.rejects(parent.decide!({ id: stale.id, allow: true, target: targets[1] }, ctx));
				assert.match((await refused).transcript.at(-1)!.text, /Action failed/);
				const unknown = await parent.prompt!({ text: "MOCK_DELEGATE unrelated read", delegate: true }, ctx);
				assert.match(unknown.transcript.at(-1)!.text, /Denied/);
				const noOptIn = await parent.prompt!({ text: "MOCK_DELEGATE mockpi" }, ctx);
				assert.doesNotMatch(noOptIn.transcript.at(-1)!.text, /DELEGATE=/);
				const team = await parent.proposals!({}, ctx);
				assert.equal(team.active, false);
				for (const c of team.children) {
					const turn = parent.prompt!({ text: `MOCK_DELEGATE ${c.handle} read`, delegate: true }, ctx);
					const request = await waitFor(async () => (await parent.proposals!({}, ctx)).pending[0]);
					assert.equal(request.action, "read");
					await parent.decide!({ id: request.id, allow: true }, ctx);
					const answer = (await turn).transcript.at(-1)!.text;
					assert.match(answer, /DELEGATE=.*status/);
					assert.doesNotMatch(answer, /Planning with/);
					if (c.kind === "acp") assert.match(answer, /child prompt/);
				}

				assert.deepEqual(
					team.children.map((c) => c.kind),
					["acp", "pi"],
				);
			} finally {
				parent.release();
			}
		}, context);
	} finally {
		await srv.close(context);
	}
});
