import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
import {
	DESKTOP,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { Presets } from "../../composer/presets.ts";

it("creates and reopens a Swarm space on desktop and mobile", async () => {
	const page = await openPage({ plugins: [".", TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	const { server, browser } = page;
	try {
		const { pi } = await thingsStore(server.host, context);
		const provider = await testModelProvider(server, { workspace: pi, by: page.as }, context);
		await (await server.client(page.as, context)).root(async (ctx) => {
			const pref = await ctx.get(MyPreferences, { key: Presets.name });
			await pref.set(
				{ version: Presets.version, value: [{ alias: "demo", provider, model: "faux-thinking", thinking: "low" }] },
				ctx,
			);
			pref.release();
		}, context);
		await page.open("/?app=ascend.app");
		await browser.click('[data-ascend-view="swarm"]');
		await browser.click("[data-new-space]");
		const form = "[data-space-setup]";
		await browser.type(`${form} input[maxlength="80"]`, "Test space");
		await browser.wait(`document.querySelector('${form} option[value="demo"]')`);
		await browser.evaluate(
			`(()=>{const el=document.querySelector('${form} select');el.value='demo';el.dispatchEvent(new Event('change',{bubbles:true}));return true})()`,
		);
		await browser.click(`${form} button[type="submit"]`);
		await browser.wait(`document.querySelector('[data-swarm-spaces] [data-session-talk]')`);
		await browser.size(PHONE);
		await browser.click("[data-swarm-threads]");
		await browser.wait(`document.querySelector('[data-swarm-spaces] summary')?.offsetHeight>0`);
		await browser.click("[data-grant-settings]");
		await browser.click("[data-swarm-authorize]");
		await browser.wait(`document.querySelector('[data-swarm-revoke]')`);
		await browser.click("[data-swarm-revoke]");
		await browser.wait(`!document.querySelector('[data-swarm-revoke]')`);
		assert.ok(await browser.evaluate(`document.querySelector('[data-swarm-spaces]').scrollWidth<=window.innerWidth`));
		await browser.click("[data-swarm-threads]");
		await browser.click("[data-swarm-list]");
		await browser.click("[data-space-key]");
		await browser.wait(`document.querySelector('[data-swarm-spaces] [data-session-talk]')`);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.pageErrors, []);
	} finally {
		await page.close(context);
	}
});
