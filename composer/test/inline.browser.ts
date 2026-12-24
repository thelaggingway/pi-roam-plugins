import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	DESKTOP,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { Presets } from "../presets.ts";

it("completes saved aliases in the typed @ menu on Home and in a native session without submitting the draft", async () => {
	const page = await openPage({ plugins: [".", TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	const { server, browser } = page;
	try {
		const store = await thingsStore(server.host, context);
		const provider = await testModelProvider(server, { workspace: store.pi, by: page.as }, context);
		await store.makeWorkspace(
			{
				kind: SessionWorkspace.name,
				workspace: store.pi,
				name: "Inline test",
				input: { model: null },
				by: { kind: "person", person: page.as.person },
			},
			context,
		);
		await (await server.client(page.as, context)).root(async (ctx) => {
			const prefs = await ctx.get(MyPreferences, { key: Presets.name });
			await prefs.set(
				{
					version: Presets.version,
					value: ["coral", "bless", "neura"].map((suffix) => ({
						provider,
						alias: `dsflash-${suffix}`,
						model: "faux-thinking",
						thinking: "high",
					})),
				},
				ctx,
			);
		}, context);
		await page.open("/?app=ascend.app");
		for (const session of [false, true]) {
			if (session) await browser.click("aside [data-ascend-session]");
			await browser.type("main [data-message]", "keep @dsflash");
			await browser.wait(`document.querySelectorAll('[data-suggestion^="@dsflash-"]').length===3`);
			await browser.click('[data-suggestion="@dsflash-coral"]');
			await browser.click('[data-inline-apply="dsflash-coral"]');
			await browser.wait(`document.querySelector('main [data-message]')?.textContent.trim()==='keep'`);
			await browser.wait(
				`document.querySelector('main [data-providers-model-trigger]')?.textContent.includes('high')`,
			);
			await browser.type("main [data-message]", " @roam-threads");
			await browser.click('[data-suggestion="Roam threads"]');
			await browser.wait(`document.querySelector('main [data-message]')?.textContent.includes('@roam:threads')`);
		}
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.pageErrors, []);
	} finally {
		await page.close(context);
	}
});
