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

it("keeps the last of 24 favorites and the footer reachable in constrained popovers", async () => {
	const page = await openPage({ plugins: [".", TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	const { server, browser } = page;
	try {
		const store = await thingsStore(server.host, context);
		const provider = await testModelProvider(server, { workspace: store.pi, by: page.as }, context);
		await (await server.client(page.as, context)).root(async (ctx) => {
			const prefs = await ctx.get(MyPreferences, { key: Presets.name });
			await prefs.set(
				{
					version: Presets.version,
					value: Array.from({ length: 24 }, (_, i) => ({
						provider,
						alias: `long-example-alias-${i}`,
						model: "faux-thinking",
						thinking: "high",
					})),
				},
				ctx,
			);
		}, context);
		await page.open("/?app=ascend.app");
		await browser.click("main [data-providers-model-trigger]");
		await browser.click('[data-picker-tab="favorites"]');
		await browser.wait(`document.querySelectorAll('[data-providers-model="faux-thinking"]').length===24`);
		for (const [width, height] of [
			[520, 460],
			[380, 325],
			[300, 175],
		]) {
			await browser.evaluate(
				`(() => {const popup=document.querySelector('[data-composer-model-picker]'); popup.style.setProperty('--available-height','${height}px');popup.style.setProperty('--available-width','${width}px');})()`,
			);
			await browser.wait(`document.querySelector('[data-composer-model-picker]').offsetHeight<=${height}`);
			const ok = await browser.evaluate(`(() => {
 const popup=document.querySelector('[data-composer-model-picker]'),panel=popup.firstElementChild,list=popup.querySelector('[data-providers-models]'),link=popup.querySelector('a'),last=list.querySelectorAll('[data-providers-model]')[23];
 const fits=(inner,outer)=>{const a=inner.getBoundingClientRect(),b=outer.getBoundingClientRect();return a.top>=b.top-1&&a.bottom<=b.bottom+1&&a.left>=b.left-1&&a.right<=b.right+1};
 list.scrollTop=list.scrollHeight;last.scrollIntoView({block:'nearest'});
 const reachable=fits(last,list)&&fits(last,popup);
 link.scrollIntoView({block:'nearest'});
 return {reachable,footer:fits(link,popup),horizontal:panel.scrollWidth<=panel.clientWidth+1&&list.scrollWidth<=list.clientWidth+1,ordinary:${height}<300||panel.scrollHeight<=panel.clientHeight+1};})()`);
			assert.deepEqual(
				ok,
				{ reachable: true, footer: true, horizontal: true, ordinary: true },
				`${width}x${height}: ${JSON.stringify(ok)}`,
			);
		}
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.pageErrors, []);
	} finally {
		await page.close(context);
	}
});
