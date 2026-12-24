import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	DESKTOP,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { InstaboxMachineKind } from "../../fleet-instabox/contract.ts";
import { InstaboxController } from "../../fleet-instabox/own.ts";
import { startMockInstaboxApi } from "../../fleet-instabox/test/mock-instabox-api.mjs";

it("completes registered InstaBox names without starting or connecting to the VM", async () => {
	const api = await startMockInstaboxApi();
	const machine = api.seedMachine({ id: "sbx_paused_inline", name: "sleeping-box", state: "suspended" });
	const page = await openPage({ plugins: [".", TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	const { server, browser } = page;
	try {
		const store = await thingsStore(server.host, context);
		await testModelProvider(server, { workspace: store.pi, by: page.as }, context);
		const client = await server.client(page.as, context);
		await client.root(async (ctx) => {
			const ctrl = await ctx.get(InstaboxController, {});
			await ctrl.configure({ apiBaseUrl: api.baseUrl }, ctx);
			ctrl.release();
		}, context);
		await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			await makeThing(
				things,
				InstaboxMachineKind,
				{
					workspace: store.pi,
					name: "Sleeping Box",
					input: { mode: "attach", machineId: machine.id, workspaceDir: "/tmp" },
					by: { kind: "person", person: page.as.person },
				},
				ctx,
			);
			things.release();
		}, context);
		await page.open("/?app=ascend.app");
		await browser.wait(`document.querySelector('main [data-message]')`);
		await browser.type("main [data-message]", "Review @sleeping-box");
		await browser.click('[data-suggestion="Sleeping Box"]');
		await browser.wait(
			`document.querySelector('main [data-message]')?.textContent.includes('@instabox:sleeping-box')`,
		);
		assert.equal(api.counters.resumeCount, 0);
		assert.equal(api.counters.startCount, 0);
		assert.equal(api.counters.sshTokenCalls, 0);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.pageErrors, []);
	} finally {
		await page.close(context);
		await api.close();
	}
});
