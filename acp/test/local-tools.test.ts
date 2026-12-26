import assert from "node:assert/strict";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context, Workspace } from "@earendil-works/pi-roam/v1";
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
import {
	owner,
	person,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { Presets } from "../../composer/presets.ts";
import { AcpProviderKind, AcpSessionKind } from "../contract.ts";

it("private signed-in owner only: host fixture on new and resume, stale approval, ACL revocation, no carryover", async (t) => {
	const home = mkdtempSync(join(process.env.HOME!, ".local-test-"));
	const old = process.env.HOME;
	process.env.HOME = home;
	t.after(() => {
		if (old) process.env.HOME = old;
		else delete process.env.HOME;
		rmSync(home, { recursive: true, force: true });
	});
	const bin = join(home, ".local/bin");
	mkdirSync(bin, { recursive: true });
	const agy = join(bin, "agy");
	copyFileSync(join(process.cwd(), "acp/test/mock-acp-agent.mjs"), agy);
	chmodSync(agy, 0o700);
	writeFileSync(join(bin, "executor"), "#!/bin/sh\nexit 1\n", { mode: 0o700 });
	writeFileSync(join(home, "fixture-auth"), "mock-auth");
	const srv = await testServer({ plugins: [".", TEST_MODEL_PROVIDER] }, context);
	try {
		const { pi } = await thingsStore(srv.host, context);
		const alice = await owner(srv, context);
		const model = await testModelProvider(srv, { workspace: pi, by: alice }, context);
		const client = await srv.client(alice, context);
		await client.root(async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			const profileDir = join(home, "provider-only");
			const data = join(profileDir, ".gemini", "antigravity-cli");
			mkdirSync(data, { recursive: true, mode: 0o700 });
			writeFileSync(join(profileDir, "enforce-fixture-login"), "");
			const marker = join(data, "fixture-login");
			writeFileSync(marker, "test fixture");
			const providerId = (
				await ws.makeThing!(
					{
						kind: AcpProviderKind.name,
						name: "Local fixture",
						input: { harness: "antigravity", binaryPath: agy, profileDir },
					},
					ctx,
				)
			).thing;
			const thing = (
				await ws.makeThing!(
					{ kind: AcpSessionKind.name, name: "Private", input: { providerId, folder: srv.home } },
					ctx,
				)
			).thing;
			const parent = await ctx.get(AcpSessionKind.contract, { workspace: pi, thing });
			const selection = { names: [] as string[], machineFile: false };
			const review = async () => ({ ...selection, receipt: (await parent.localReview!(selection, ctx)).receipt });
			const text = "TEST_LOCAL";
			const vibe = join(bin, "vibe-acp");
			copyFileSync(agy, vibe);
			chmodSync(vibe, 0o775);
			const vibeProvider = (
				await ws.makeThing!(
					{
						kind: AcpProviderKind.name,
						name: "Vibe fixture",
						input: { harness: "mistral-vibe", binaryPath: vibe },
					},
					ctx,
				)
			).thing;
			const vibeThread = (
				await ws.makeThing!(
					{ kind: AcpSessionKind.name, name: "Vibe", input: { providerId: vibeProvider, folder: srv.home } },
					ctx,
				)
			).thing;
			const v = await ctx.get(AcpSessionKind.contract, { workspace: pi, thing: vibeThread });
			for (let i = 0; i < 2; i++) {
				const grant = await v.localReview!(selection, ctx);
				const state = await v.prompt!({ text, local: { ...selection, receipt: grant.receipt } }, ctx);
				assert.match(state.transcript.at(-1)!.text, /fixture=host/);
			}
			const first = await review();
			assert.ok(!JSON.stringify(first).includes("mock-auth"));
			const send = (local: typeof first) => parent.prompt!({ text, local }, ctx);
			await srv.host.root(
				async (unsigned) => {
					const ref = await unsigned.get(AcpSessionKind.contract, { workspace: pi, thing });
					await assert.rejects(ref.localReview!(selection, unsigned));
					await assert.rejects(ref.prompt!({ text, local: first }, unsigned));
				},
				context,
				{ principal: alice },
			);
			const result = await send(first);
			assert.match(result.transcript.at(-1)!.text, /fixture=host/);
			await assert.rejects(send(first));
			const isolated = await parent.prompt!({ text }, ctx);
			assert.match(isolated.transcript.at(-1)!.text, /fixture=isolated/);
			const second = await review();
			assert.match((await send(second)).transcript.at(-1)!.text, /fixture=host/);
			const mcp = { names: ["executor"], machineFile: false };
			for (let i = 0; i < 2; i++) {
				const grant = await parent.localReview!(mcp, ctx);
				const attached = await parent.prompt!({ text: "TEST_MCP", local: { ...mcp, receipt: grant.receipt } }, ctx);
				assert.match(attached.transcript.at(-1)!.text, /mcp=present/);
			}
			assert.match((await parent.prompt!({ text: "TEST_MCP" }, ctx)).transcript.at(-1)!.text, /mcp=absent/);
			const prefs = await ctx.get(MyPreferences, { key: Presets.name });
			const target = { alias: "localpi", provider: model, model: "faux-thinking", thinking: "high" as const };
			await prefs.set({ version: Presets.version, value: [target] }, ctx);
			const destination = await parent.handoff!({ target, text: "fixture" }, ctx);
			const turn = parent.prompt!({ text: `TEST_ROAM ${destination}`, delegate: true, local: await review() }, ctx);
			const pendingProposal = async () => {
				for (let i = 0; i < 150; i++) {
					const q = (await parent.proposals!({}, ctx)).pending[0];
					if (q) return q;
					await wait(50);
				}
				throw new Error("No reviewed command proposal");
			};
			const p = await pendingProposal();
			assert.equal(p.action, "existing");
			assert.equal(p.child, destination);
			assert.equal(p.text, "approved through fixture");
			const dest = await parent.reviewExisting!({ session: p.child, text: p.text }, ctx);
			await parent.decide!({ id: p.id, allow: true, requestId: dest.requestId }, ctx);
			const confirmed = await turn;
			assert.ok(confirmed.transcript.at(-1)!.text.includes(dest.requestId));
			await assert.rejects(parent.decide!({ id: p.id, allow: true, requestId: dest.requestId }, ctx));
			const mode = await parent.localMode!.watch(ctx);
			await parent.keepLocal!(await review(), ctx);
			const readMode = async (enabled: boolean) => {
				for (let i = 0; i < 60 && !!parent.localMode!.value !== enabled; i++) await wait(25);
				assert.equal(!!parent.localMode!.value, enabled);
				return parent.localMode!.value;
			};
			const threadLocal = (await readMode(true))!.id;
			unlinkSync(marker);
			await assert.rejects(
				parent.prompt!({ text: "do not send", threadLocal }, ctx),
				/Not sent: ACP authentication required/,
			);
			writeFileSync(marker, "test fixture");
			for (let i = 0; i < 2; i++)
				assert.match((await parent.prompt!({ text, threadLocal }, ctx)).transcript.at(-1)!.text, /fixture=host/);
			assert.match((await parent.prompt!({ text }, ctx)).transcript.at(-1)!.text, /fixture=isolated/);
			await assert.rejects(v.prompt!({ text, threadLocal }, ctx));
			await srv.host.root(
				async (unsigned) => {
					const ref = await unsigned.get(AcpSessionKind.contract, { workspace: pi, thing });
					await assert.rejects(ref.prompt!({ text, threadLocal }, unsigned));
				},
				context,
				{ principal: alice },
			);
			const current = await parent.session!.watch(ctx);
			try {
				const busy = parent.prompt!({ text: "HANG_FOR_CANCEL", threadLocal }, ctx).catch(() => undefined);
				for (let i = 0; i < 100 && !parent.session!.value.pendingPermission; i++) await wait(40);
				assert.ok(parent.session!.value.pendingPermission);
				await parent.disableLocal!({ id: threadLocal }, ctx);
				await Promise.race([
					busy,
					wait(4000, undefined, { ref: false }).then(() => {
						throw new Error("Turn off did not stop active local work");
					}),
				]);
			} finally {
				await current.stop();
			}

			await readMode(false);
			await assert.rejects(parent.prompt!({ text, threadLocal }, ctx));
			assert.match((await parent.prompt!({ text }, ctx)).transcript.at(-1)!.text, /fixture=isolated/);
			const changed = await review();
			chmodSync(agy, 0o777);
			await assert.rejects(send(changed));
			chmodSync(agy, 0o700);
			await parent.keepLocal!(await review(), ctx);
			const previous = (await readMode(true))!.id;
			const pending = await review();
			const other = await person(srv, { name: "Other" }, context);
			const party = { kind: "person" as const, person: other.person };
			await ws.setRole!({ thing, party, role: "viewer" }, ctx);
			await readMode(false);
			await mode.stop();
			await assert.rejects(send(pending));
			await assert.rejects(review());
			await ws.unsetRole!({ thing, party }, ctx);
			await assert.rejects(parent.prompt!({ text, threadLocal: previous }, ctx));
			const local = await review();
			const watch = await parent.session!.watch(ctx);
			try {
				const hanging = parent.prompt!({ text: "HANG_FOR_CANCEL", local }, ctx).catch(() => undefined);
				for (let i = 0; i < 100 && !parent.session!.value.pendingPermission; i++) await wait(40);
				assert.ok(parent.session!.value.pendingPermission);
				await ws.setRole!({ thing, party, role: "viewer" }, ctx);
				await Promise.race([
					hanging,
					wait(4000, undefined, { ref: false }).then(() => {
						throw new Error("Trusted turn not stopped");
					}),
				]);
				await assert.rejects(review());
			} finally {
				await watch.stop();
			}
		}, context);
	} finally {
		await srv.close(context);
	}
});
