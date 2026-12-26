import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace } from "@earendil-works/pi-roam/v1";
import {
	DESKTOP,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { InstaboxMachineKind } from "../contract.ts";
import { InstaboxController } from "../own.ts";
import { startMockInstaboxApi } from "./mock-instabox-api.mjs";

it("starts a private native Pi thread through the Ascend VM selector with a real worktree", async (t) => {
	const api = await startMockInstaboxApi({ initialProvisionState: "suspended" });
	t.after(() => api.close());
	const page = await openPage({ plugins: [".", TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	t.after(() => page.close(context));
	const { server, browser } = page;
	const { pi } = await thingsStore(server.host, context);
	await testModelProvider(server, { workspace: pi, by: page.as }, context);
	const repo = join(server.home, "vm-repo");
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
	const client = await server.client(page.as, context);
	const machine = await client.root(async (ctx) => {
		const ws = await ctx.get(Workspace, { workspace: pi });
		const ctrl = await ctx.get(InstaboxController, {});
		await ctrl.configure(
			{
				apiBaseUrl: api.baseUrl,
				launcherCommand: [process.execPath, join(process.cwd(), "fleet-instabox/test/mock-launcher.mjs")],
				launcherWorkspaceRoot: server.home,
			},
			ctx,
		);
		return (
			await ws.makeThing!(
				{
					kind: InstaboxMachineKind.name,
					name: "shared",
					input: { mode: "provision", workspaceDir: repo, boundSessionId: "*" },
				},
				ctx,
			)
		).thing;
	}, context);
	await page.open("/-/new?app=ascend.app");
	await browser.click("[data-ascend-new-instabox]:enabled");
	const target = `document.querySelector('[aria-label="InstaBox target"]')`;
	await browser.wait(`${target}?.querySelector('option[value="${machine}"]:enabled')`);
	await browser.evaluate(
		`{const el=${target};el.value='${machine}';el.dispatchEvent(new Event('change',{bubbles:true}))}`,
	);
	const form = "[data-ascend-instabox-composer]";
	await browser.wait(`document.querySelector('${form} input')`);
	await browser.evaluate(
		`{const el=document.querySelector('${form} input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(repo)});el.dispatchEvent(new Event('input',{bubbles:true}))}`,
	);
	await browser.type(`${form} textarea`, "inspect");
	assert.equal(api.counters.resumeCount, 0);
	await browser.click(`${form} button[type="submit"]:enabled`);
	try {
		await browser.wait(`location.pathname.includes('/session/')`);
	} catch (e) {
		console.error(await browser.evaluate("document.body.innerText.slice(-900)"));
		throw e;
	}
	assert.equal(api.counters.resumeCount, 1);
	assert.equal(api.counters.provisionCount, 1);
	assert.equal((await readdir(server.home)).filter((s) => s.startsWith("vm-repo-pi-")).length, 1);
});
