import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	DESKTOP,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";

it("writes an approved local page on desktop and searches it on a phone", async () => {
	const page = await openPage({ plugins: [".", TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	const { server, browser } = page;
	try {
		const { pi } = await thingsStore(server.host, context);
		await testModelProvider(server, { workspace: pi, by: page.as }, context);
		await page.open("/?app=ascend.app");
		await browser.click("[data-ascend-more-views]");
		await browser.click('[data-ascend-view="knowledge"]');
		const root = "[data-knowledge]";
		await browser.click(`${root} header button`);
		for (const [key, value] of Object.entries({
			project: "Operations",
			title: "Retention",
			body: "Keep worktrees until verified",
			source: "Guide",
		}))
			await browser.type(`${root} [name="${key}"]`, value);
		await browser.click(`${root} form button[type="submit"]`);
		await browser.wait(`document.querySelector('${root} summary b')?.textContent==='Retention'`);
		await browser.size(PHONE);
		await browser.type(`${root} input[type="search"]`, "verified");
		await browser.click(`${root} details summary`);
		await browser.wait(`document.querySelector('${root} details[open] pre')?.textContent.includes('worktrees')`);
		assert.ok(await browser.evaluate(`document.querySelector('${root}').scrollWidth<=window.innerWidth`));
		await browser.click(`${root} [data-embedding] summary`);
		await browser.type(`${root} [name="embeddingKey"]`, "mock-key");
		await browser.click(`${root} [data-embedding] button[type="submit"]`);
		await browser.wait(`document.querySelector('[data-embedding] summary')?.textContent.includes('Key saved')`);
		assert.equal(await browser.evaluate(`document.querySelector('[name="embeddingKey"]').value`), "");
		assert.ok(await browser.evaluate(`document.querySelector('${root}').scrollWidth<=window.innerWidth`));
		await browser.click(`${root} [data-shared] summary`);
		await browser.type(`${root} [name="sharedKeyName"]`, "Readonly sample");
		await browser.click(`${root} [data-shared] button[type="submit"]`);
		await browser.wait(`document.querySelector('[data-shared-token-reveal] code')?.textContent.startsWith('knw_')`);
		assert.ok(await browser.evaluate(`document.querySelector('${root}').scrollWidth<=window.innerWidth`));
		await browser.click(`${root} [data-shared-token-reveal] button:last-child`);
		await browser.wait(`!document.querySelector('[data-shared-token-reveal]')`);
		await browser.size(DESKTOP);
		await page.open("/?app=ascend.app");
		await browser.type("main [data-message]", "keep ");
		await browser.click("main [data-context-browse]");
		await browser.click('[data-context-provider="knowledge.pages"]');
		await browser.wait(`document.querySelector('[data-context-dialog]')?.textContent.includes('Retention')`);
		await browser.click("[data-context-result]");
		await browser.click("[data-context-insert]");
		await browser.wait(
			`document.querySelector('main [data-message]')?.textContent.includes('Knowledge: Operations / Retention')`,
		);
		const message = String(await browser.evaluate(`document.querySelector('main [data-message]').textContent`));
		assert.match(message, /keep/);
		assert.doesNotMatch(message, /worktrees|Guide/);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.pageErrors, []);
	} finally {
		await page.close(context);
	}
});
