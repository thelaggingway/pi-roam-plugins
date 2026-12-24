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
import { Presets } from "../../composer/presets.ts";

it("browses providers on Home and in session, pins and inserts a preset without sending", async () => {
	const page = await openPage({ plugins: [".", TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	const { server, browser } = page;
	try {
		const store = await thingsStore(server.host, context);
		const provider = await testModelProvider(server, { workspace: store.pi, by: page.as }, context);
		for (const name of ["Inline test", "Other conversation"])
			await store.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					workspace: store.pi,
					name,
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
			await browser.type("main [data-message]", "keep ");
			await browser.click("main [data-context-browse]");
			await browser.wait(`document.querySelectorAll('[data-context-provider]').length>=10`);
			if (session) {
				await browser.wait(`document.querySelector('[aria-label="Unpin @dsflash-coral"]')`);
			}
			await browser.click('[data-context-provider="composer.presets"]');
			await browser.click('[data-context-result="dsflash-coral"]');
			if (!session) {
				await browser.click('[aria-label="Pin @dsflash-coral"]');
				await browser.wait(`document.querySelector('[aria-label="Unpin @dsflash-coral"]')`);
			}
			await browser.click("[data-context-insert]");
			await browser.click('[data-inline-apply="dsflash-coral"]');
			await browser.wait(`document.querySelector('main [data-message]')?.textContent.trim()==='keep'`);
			await browser.wait(
				`document.querySelector('main [data-providers-model-trigger]')?.textContent.includes('high')`,
			);
		}

		await browser.click("main [data-context-browse]");
		await browser.click('[data-context-provider="swarm.delegation"]');
		await browser.click('[data-context-result="reviewer"]');
		await browser.click("[data-context-insert]");
		await browser.wait(
			`document.querySelector('main [data-message]')?.textContent.includes('Proposed reviewer role')`,
		);
		await browser.click("main [data-context-browse]");
		await browser.click('[data-context-native="pi.sessions.session"]');
		await browser.wait(`document.querySelector('[data-context-dialog]')?.textContent.includes('Sessions')`);
		await browser.click("[data-context-chip]");
		await browser.wait(
			`!document.querySelector('[data-context-dialog]') && /Inline test|Other conversation/.test(document.querySelector('main [data-message]')?.textContent)`,
		);
		await browser.type("main [data-message]", " @devices");
		await browser.click('[data-suggestion="This device"]');
		await browser.wait(`document.querySelector('main [data-message]')?.textContent.includes('Device: This device')`);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.pageErrors, []);
	} finally {
		await page.close(context);
	}
});
