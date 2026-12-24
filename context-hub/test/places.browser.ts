import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	DESKTOP,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";

it("completes a session outside the native chip scope", async () => {
	const folder = mkdtempSync(join(tmpdir(), "hub-place-"));
	const page = await openPage({ plugins: [".", TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	const { server, browser } = page;
	try {
		const store = await thingsStore(server.host, context);
		await testModelProvider(server, { workspace: store.pi, by: page.as }, context);
		const by = { kind: "person", person: page.as.person } as const;
		const project = await store.makeWorkspace(
			{ kind: Project.name, workspace: store.pi, name: "Shop Portal", input: { folder }, by },
			context,
		);
		await store.makeWorkspace(
			{ kind: SessionWorkspace.name, workspace: project, name: "Deploy fix", input: { model: null }, by },
			context,
		);
		await page.open("/?app=ascend.app");
		await browser.wait(`document.querySelector('main [data-message]')`);
		await browser.type("main [data-message]", "Review @deploy-fix");
		await browser.click('[data-suggestion="Deploy fix"]');
		await browser.wait(
			`document.querySelector('main [data-message]')?.textContent.includes('Review @session:deploy-fix')`,
		);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.pageErrors, []);
	} finally {
		await page.close(context);
		rmSync(folder, { recursive: true, force: true });
	}
});
