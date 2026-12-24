import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
import {
	DESKTOP,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { APP_LIST_PATH } from "../../executor/apps.ts";
import { ExecutorBridge, ExecutorInlineApps, ExecutorInlineRefresh } from "../../executor/contract.ts";

it("loads once on first opted-in @, never sends the query, and inserts dynamic references without deployment IDs", async () => {
	const page = await openPage({ plugins: [".", TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	const { server, browser } = page;
	const dir = mkdtempSync(join(tmpdir(), "inline-executor-"));
	const bin = join(dir, "mock.mjs");
	const log = join(dir, "calls");
	try {
		const store = await thingsStore(server.host, context);
		await testModelProvider(server, { workspace: store.pi, by: page.as }, context);
		writeFileSync(
			bin,
			`#!/usr/bin/env node
import {appendFileSync,readFileSync} from 'node:fs';
const args=process.argv.slice(2);const stdin=readFileSync(0,'utf8');
appendFileSync(${JSON.stringify(log)},JSON.stringify({args,stdin})+'\\n');
console.log(JSON.stringify({status:'completed',execution:{ok:true,value:{path:${JSON.stringify(APP_LIST_PATH)},ok:true,value:[{slug:'firecrawl',name:'Firecrawl',activeVersion:'dpl_not-for-insertion'},{slug:'zeta-site',name:'Vendor Docs'}]}}}));
`,
			{ mode: 0o700 },
		);
		const client = await server.client(page.as, context);
		await client.root(async (ctx) => {
			const b = await ctx.get(ExecutorBridge, {});
			await b.setConfig({ binaryPath: bin }, ctx);
			b.release();
			for (const setting of [ExecutorInlineApps, ExecutorInlineRefresh]) {
				const pref = await ctx.get(MyPreferences, { key: setting.name });
				await pref.set({ version: setting.version, value: true }, ctx);
				pref.release();
			}
		}, context);
		await page.open("/?app=ascend.app");
		await browser.wait(`document.querySelector('main [data-message]')`);
		assert.equal(existsSync(log), false);
		await browser.type("main [data-message]", "Use @firecrawl");
		await browser.wait(`document.querySelector('[data-suggestion="Firecrawl"]')`);
		for (const type of ["keyDown", "keyUp"])
			await browser.call("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
		await browser.wait(`document.querySelector('main [data-message]')?.textContent.includes('@executor:firecrawl')`);
		await browser.call("Input.insertText", { text: "and" });
		assert.equal(
			await browser.evaluate(`document.querySelector('main [data-message]').textContent`),
			"Use @executor:firecrawl and",
		);
		await browser.call("Input.insertText", { text: " @zeta-site" });
		await browser.click('[data-suggestion="Vendor Docs"]');
		await browser.wait(`document.querySelector('main [data-message]')?.textContent.includes('@executor:zeta-site')`);
		assert.doesNotMatch(
			await browser.evaluate<string>(`document.querySelector('main [data-message]').textContent`),
			/dpl_/,
		);
		const raw = readFileSync(log, "utf8").trim();
		assert.equal(raw.split("\n").length, 1);
		assert.doesNotMatch(raw, /firecrawl|zeta|Use @/);
		assert.equal(JSON.parse(raw).stdin, "{}");
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.pageErrors, []);
	} finally {
		await page.close(context);
		rmSync(dir, { force: true, recursive: true });
	}
});
