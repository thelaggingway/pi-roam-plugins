import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace } from "@earendil-works/pi-roam/v1";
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
import { AcpProviderKind, AcpSessionKind } from "../../acp/contract.ts";

it("completes cross-project sessions and projects in Pi and both mock ACP providers", async () => {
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
		await browser.type("main [data-message]", " and @shop-portal");
		await browser.click('[data-suggestion-group="context-hub.completions"] [data-suggestion="Shop Portal"]');
		await browser.wait(`document.querySelector('main [data-message]')?.textContent.includes('@project:shop-portal')`);
		const client = await server.client(page.as, context);
		for (const harness of ["antigravity", "mistral-vibe"]) {
			const id = await client.root(async (ctx) => {
				const ws = await ctx.get(Workspace, { workspace: store.pi });
				try {
					const provider = await ws.makeThing!(
						{
							kind: AcpProviderKind.name,
							name: harness,
							input: {
								harness,
								binaryPath: join(
									process.cwd(),
									"acp/test",
									harness === "antigravity" ? "mock-acp-agent.mjs" : "mock-vibe-agent.mjs",
								),
							},
						},
						ctx,
					);
					const ref = await ctx.get(AcpProviderKind.contract, { workspace: store.pi, thing: provider.thing });
					try {
						await ref.refreshModels!({}, ctx);
					} finally {
						ref.release();
					}
					return (
						await ws.makeThing!(
							{
								kind: AcpSessionKind.name,
								name: `${harness} chat`,
								input: { providerId: provider.thing, folder },
							},
							ctx,
						)
					).thing;
				} finally {
					ws.release();
				}
			}, context);
			await page.open("/?app=ascend.app");
			await browser.click(`[data-ascend-acp="${id}"]`);
			const input = "[data-acp-prompt-input]";
			await browser.wait(`document.querySelector('${input}')`);
			for (const [query, text] of [
				["deploy-fix", "session:deploy-fix"],
				["shop-portal", "project:shop-portal"],
				["roam-threads", "roam:threads"],
			]) {
				const existing = query === "shop-portal";
				await browser.type(input, ` @${query}${existing ? " " : ""}`);
				if (existing) {
					for (const type of ["keyDown", "keyUp"])
						await browser.call("Input.dispatchKeyEvent", {
							type,
							key: "ArrowLeft",
							code: "ArrowLeft",
							windowsVirtualKeyCode: 37,
						});
					await browser.wait(`document.querySelector('[data-acp-inline-presets] button')`);
					for (const type of ["keyDown", "keyUp"])
						await browser.call("Input.dispatchKeyEvent", {
							type,
							key: "Tab",
							code: "Tab",
							windowsVirtualKeyCode: 9,
						});
				} else await browser.click("[data-acp-inline-presets] button");
				await browser.wait(`document.querySelector('${input}').value.includes('@${text}')`);
				await browser.call("Input.insertText", { text: "now" });
				assert.ok(await browser.evaluate(`document.querySelector('${input}').value.endsWith('@${text} now')`));
			}
		}
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.pageErrors, []);
	} finally {
		await page.close(context);
		rmSync(folder, { recursive: true, force: true });
	}
});
