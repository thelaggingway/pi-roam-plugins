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

import { empty } from "../library.ts";
import { Store } from "../server.ts";
import { SharedManager } from "../shared.ts";

it("manages shared cards and settings on a phone and inserts only a citation on desktop", async () => {
	const page = await openPage({ plugins: [".", TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	const { server, browser } = page;
	try {
		const { pi } = await thingsStore(server.host, context);
		await testModelProvider(server, { workspace: pi, by: page.as }, context);
		const { token } = await (await server.client(page.as, context)).root(
			async (ctx) => (await ctx.get(SharedManager, {})).mint({ name: "browser", days: 1, write: true }, ctx),
			context,
		);
		const seed = await fetch(`http://127.0.0.1:${server.port}/x/knowledge/v1/documents`, {
			method: "POST",
			headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
			body: JSON.stringify({
				domain: "Projects",
				project: "Operations",
				title: "Shared card",
				source: "Report",
				body: "Shared content",
			}),
		});
		assert.equal(seed.status, 201);
		await server.host.root(async (ctx) => {
			const db = await ctx.get(Store, {});
			const book = empty();
			book.pages.push({
				domain: "Projects",
				project: "Operations",
				title: "Shared card",
				source: "Report",
				body: "Shared content",
				id: "old",
				at: 1,
				version: 1,
				history: [],
				session: "old",
			});
			await db.put({ owner: page.as.person, data: { book, token: "", generation: 0 } }, ctx);
		}, context);
		await page.open("/?app=ascend.app");
		await browser.click("[data-ascend-more-views]");
		await browser.click('[data-ascend-view="knowledge"]');
		const root = "[data-knowledge]";
		await browser.wait(
			`document.querySelector('[data-shared-browse] article')?.textContent.includes('Shared content')`,
		);
		assert.deepEqual(
			await browser.evaluate(
				`Array.from(document.querySelectorAll('${root} nav [data-view]'), b => b.dataset.view)`,
			),
			["shared", "settings"],
		);
		await browser.size(PHONE);
		await browser.click("[data-retirement] > button");
		await browser.wait(`document.querySelector('[data-retirement] summary')?.textContent.includes('Already shared')`);
		await browser.click("[data-retirement] summary");
		await browser.click("[data-retirement] details button");
		await browser.wait(`!document.querySelector('[data-retirement]')`);
		assert.ok(await browser.evaluate(`document.querySelector('${root}').scrollWidth<=window.innerWidth`));
		await browser.click(`${root} [data-add-shared]`);
		for (const [key, value] of Object.entries({
			project: "Fleet",
			title: "Owner report",
			body: "Manual shared summary",
			source: `https://app.notion.com/p/${"b".repeat(32)}`,
		}))
			await browser.type(`[data-create-shared] [name="${key}"]`, value);
		await browser.click(`[data-create-shared] button[type="submit"]`);
		await browser.wait(
			`document.querySelector('[data-shared-browse]')?.textContent.includes('Manual shared summary')`,
		);
		await browser.type('[data-shared-browse] input[type="search"]', "Operations");
		await browser.click('[data-shared-browse] input[type="search"] + button');
		await browser.wait(
			`document.querySelectorAll('[data-shared-browse] article').length === 1 &&
			 document.querySelector('[data-shared-browse] article')?.textContent.includes('Shared content')`,
		);
		await browser.click(`${root} [data-view="settings"]`);
		assert.doesNotMatch(
			String(await browser.evaluate(`document.querySelector('${root}').textContent`)),
			/private export|Export approved Markdown/i,
		);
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
		await browser.wait(`document.querySelector('[data-context-dialog]')?.textContent.includes('Shared card')`);
		const seedId = (await seed.json()).data.id;
		await browser.click(`[data-context-result="${seedId}"]`);
		await browser.click("[data-context-insert]");
		await browser.wait(
			`document.querySelector('main [data-message]')?.textContent.includes('Knowledge: Operations / Shared card')`,
		);
		const message = String(await browser.evaluate(`document.querySelector('main [data-message]').textContent`));
		assert.match(message, /keep/);
		assert.doesNotMatch(message, /Shared content|Manual shared summary|Report/);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.pageErrors, []);
	} finally {
		await page.close(context);
	}
});
