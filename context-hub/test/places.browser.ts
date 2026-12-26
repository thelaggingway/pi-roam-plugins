import assert from "node:assert/strict";
import {
	chmodSync,
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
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
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { AcpProviderKind, AcpSessionKind } from "../../acp/contract.ts";

it("distinguishes GitHub repositories, cross-project sessions and projects in Pi and both mock ACP providers", async () => {
	const folder = mkdtempSync(join(tmpdir(), "hub-place-"));
	const page = await openPage({ plugins: [".", TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	const { server, browser } = page;
	const original = process.env.PATH;
	const log = join(folder, "calls");
	try {
		// Only this isolated test process sees the mock CLI. Never invoke the installed GitHub client.
		writeFileSync(
			join(folder, "gh"),
			`#!/bin/sh
printf '%s\\n' "$*" >> "${log}"
printf '%s\\n' '[{"id":9532,"full_name":"example/shop-portal","visibility":"private","description":"Private store fixture"}]'
`,
			{ mode: 0o755 },
		);
		process.env.PATH = `${folder}:${original}`;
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
		await page.open("/?app=ascend.app&modal=pi.chrome.me/github");
		const toggle = "[data-github-settings] input";
		await browser.wait(`document.querySelector('${toggle}')`);
		assert.equal(await browser.evaluate(`document.querySelector('${toggle}').checked`), false);
		await browser.click(toggle);
		await browser.wait(`!document.querySelectorAll('${toggle}')[1].disabled`);
		await browser.click("[data-github-settings] label:last-of-type input");
		await browser.wait(`document.querySelectorAll('${toggle}')[1].checked`);
		await page.open("/?app=ascend.app");
		await browser.wait(`document.querySelector('main [data-message]')`);
		await browser.click("main [data-context-browse]");
		await browser.click('[data-context-provider="github.repositories"]');
		await browser.wait(`document.querySelector('[data-context-dialog]').textContent.includes('Load repositories')`);
		assert.equal(existsSync(log), false);
		await browser.click('[aria-label="Close context"]');
		await browser.type("main [data-message]", "Review @deploy-fix");
		await browser.click('[data-suggestion="Deploy fix"]');
		await browser.wait(
			`document.querySelector('main [data-message]')?.textContent.includes('Review @session:deploy-fix')`,
		);
		await browser.type("main [data-message]", " and @shop-portal");
		await browser.wait(
			`document.querySelector('[data-suggestion="example/shop-portal"]')?.textContent.includes('GitHub repositories')`,
		);
		await browser.click('[data-suggestion-group="context-hub.completions"] [data-suggestion="Shop Portal"]');
		await browser.wait(`document.querySelector('main [data-message]')?.textContent.includes('@project:shop-portal')`);
		await browser.call("Input.insertText", { text: "and @github" });
		await browser.click('[data-suggestion="example/shop-portal"]');
		await browser.wait(
			`document.querySelector('main [data-message]')?.textContent.includes('@github:example/shop-portal')`,
		);
		await browser.call("Input.insertText", { text: "now" });
		await browser.wait(
			`document.querySelector('main [data-message]')?.textContent.includes('@github:example/shop-portal now')`,
		);
		await browser.click("main [data-context-browse]");
		await browser.click('[data-context-provider="github.repositories"]');
		await browser.click('[data-context-result="9532"]');
		await browser.wait(
			`document.querySelector('[data-context-dialog]').textContent.includes('Private store fixture')`,
		);
		await browser.click('[aria-label="Close context"]');
		await browser.click("aside [data-ascend-session]");
		await browser.wait(
			`document.querySelector('aside [data-ascend-session][aria-current="page"]') && document.querySelector('main [data-message]')?.textContent.trim()===''`,
		);
		await browser.type("main [data-message]", "Check @github");
		await browser.wait(`document.querySelector('[data-suggestion="example/shop-portal"]')`);
		for (const type of ["keyDown", "keyUp"])
			await browser.call("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
		await browser.wait(
			`document.querySelector('main [data-message]')?.textContent.includes('@github:example/shop-portal')`,
		);
		const client = await server.client(page.as, context);
		for (const harness of ["antigravity", "mistral-vibe"]) {
			const mock = join(folder, ".local/bin", harness === "antigravity" ? "agy" : "vibe-acp");
			mkdirSync(join(folder, ".local/bin"), { recursive: true });
			copyFileSync(join(process.cwd(), "acp/test/mock-acp-agent.mjs"), mock);
			chmodSync(mock, 0o700);
			const { id, providerId } = await client.root(async (ctx) => {
				const ws = await ctx.get(Workspace, { workspace: store.pi });
				try {
					const provider = await ws.makeThing!(
						{
							kind: AcpProviderKind.name,
							name: harness,
							input: {
								harness,
								binaryPath: mock,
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
					return {
						providerId: provider.thing,
						id: (
							await ws.makeThing!(
								{
									kind: AcpSessionKind.name,
									name: `${harness} chat`,
									input: { providerId: provider.thing, folder },
								},
								ctx,
							)
						).thing,
					};
				} finally {
					ws.release();
				}
			}, context);
			await page.open("/?app=ascend.app");
			await browser.click("aside [data-ascend-session]");
			await browser.wait(`document.querySelector('aside [data-ascend-session][aria-current="page"]')`);
			await browser.type("main [data-message]", ` @${harness}-chat`);
			await browser.click(`[data-suggestion="${harness} chat"]`);
			await browser.wait(
				`document.querySelector('main [data-message]')?.textContent.includes('@acp:${harness}-chat')`,
			);
			await browser.click(`[data-ascend-acp="${id}"]`);
			const input = "[data-acp-prompt-input]";
			await browser.wait(`document.querySelector('${input}')`);
			await browser.type(input, "@github");
			await browser.click("[data-acp-inline-presets] button:has(svg)");
			await browser.wait(`document.querySelector('${input}').value==='@github:example/shop-portal '`);
			for (const [query, text] of [
				["deploy-fix", "session:deploy-fix"],
				[`acp:${harness}-chat`, `acp:${harness}-chat`],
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
					// GitHub and a project have equal alias scores. Select the local row deliberately.
					await browser.wait(
						`document.querySelector('[data-acp-inline-presets] button:has(svg)') && document.querySelector('[data-acp-inline-presets]')?.textContent.includes('Projects')`,
					);
					const offset = await browser.evaluate<number>(
						`Array.from(document.querySelectorAll('[data-acp-inline-presets] button')).findIndex(b=>b.textContent.includes('Projects'))`,
					);
					assert.ok(offset >= 0);
					for (let i = 0; i < offset; i++)
						for (const type of ["keyDown", "keyUp"])
							await browser.call("Input.dispatchKeyEvent", {
								type,
								key: "ArrowDown",
								code: "ArrowDown",
								windowsVirtualKeyCode: 40,
							});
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
			await browser.type(input, " @roam ");
			await browser.wait(`document.querySelector('[data-acp-delegate-hint]')`);
			await browser.click("[data-acp-delegate-hint] button");
			await browser.wait(`document.querySelector('[data-acp-delegate-armed]')`);
			await browser.click("[data-acp-delegate-armed] button");
			await browser.wait(`document.querySelector('[data-acp-delegate-hint]')`);
			await browser.size(PHONE);
			await browser.wait(`document.querySelector('[data-mobile-thread] [data-acp-transcript]')`);
			await browser.click("[data-acp-session-trigger]");
			await browser.wait(
				`document.querySelector('[data-acp-session-sheet][data-presentation="sheet"] [data-acp-usage-footer]')`,
			);
			await browser.evaluate(
				`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>Promise.allSettled(document.querySelector('[data-acp-session-sheet]').getAnimations().map(a=>a.finished)).then(()=>resolve(true)))))`,
			);
			await browser.click('[aria-label="Close session settings"]');
			await browser.wait(`!document.querySelector('[data-acp-session-sheet]')`);
			await browser.click('[aria-label="Composer tools"]');
			await browser.wait(`document.querySelector('[data-acp-extras]').offsetHeight>0`);
			await browser.click("[data-acp-open-handoff]");
			await browser.wait(`document.querySelector('[data-acp-handoff] textarea')?.value.includes('@roam')`);
			await browser.click("[data-acp-handoff] button[aria-pressed=false]");
			await browser.wait(`document.querySelector('[data-acp-handoff] input[type=text]')`);
			await browser.click("[data-acp-close-handoff]");
			await browser.wait(`!document.querySelector('[data-acp-handoff]')`);
			await browser.click('[aria-label="Composer tools"]');
			const home = process.env.HOME;
			try {
				process.env.HOME = folder;
				await browser.click("[data-acp-local-open]");
				await browser.wait(`document.querySelector('[data-acp-local]')`);
				assert.equal(await browser.evaluate(`document.querySelector('[data-acp-send]').disabled`), true);
				await browser.click("[data-acp-local] label:last-of-type input");
				await browser.wait(`!document.querySelector('[data-acp-send]').disabled`);
				await browser.click("[data-acp-keep-local]");
				await browser.wait(`document.querySelector('[data-acp-thread-local]')`);
				await page.open(`/-/acp/${id}/${store.pi}?app=ascend.app`);
				await browser.wait(`document.querySelector('${input}')`);
				await browser.wait(`document.querySelector('[data-acp-thread-local]')`);
				await browser.click("[data-acp-thread-local] button");
				await browser.wait(`!document.querySelector('[data-acp-thread-local]')`);
				if (!(await browser.evaluate(`document.querySelector('${input}').value.length`)))
					await browser.type(input, "test");
				await browser.wait(`!document.querySelector('[data-acp-local]')`);
			} finally {
				if (home === undefined) delete process.env.HOME;
				else process.env.HOME = home;
			}
			await browser.click('[aria-label="Composer tools"]');
			await browser.click("[data-acp-github-open]");
			await browser.wait(`document.querySelector('[data-acp-github] input[type=password]')`);
			await browser.click("[data-acp-github] button");
			await browser.wait(`!document.querySelector('[data-acp-github]')`);
			await browser.click('[aria-label="Composer tools"]');
			await browser.click("[data-acp-share]");
			await browser.wait(`document.querySelector('[data-things-manage="share"]')`);
			for (const type of ["keyDown", "keyUp"])
				await browser.call("Input.dispatchKeyEvent", {
					type,
					key: "Escape",
					code: "Escape",
					windowsVirtualKeyCode: 27,
				});
			await browser.wait(`!document.querySelector('[data-things-manage="share"]')`);
			await browser.click("[data-acp-send]");
			await browser.wait(`document.querySelector('[data-acp-tool-status="completed"]')`);
			const height = await browser.evaluate<number>(`document.querySelector('[data-acp-transcript]').clientHeight`);
			console.log("ACP mobile transcript height", height);
			assert.ok(height > 640);
			assert.equal(
				await browser.evaluate(
					`document.querySelector('[data-acp-tool-card]').open || document.querySelector('[data-acp-thought]').open`,
				),
				false,
			);
			await browser.click("[data-acp-tool-card] summary");
			await browser.wait(`document.querySelector('[data-acp-tool-diff]').offsetHeight>0`);
			await browser.wait(`document.querySelector('[data-acp-session-status="idle"]')`);
			await browser.type(input, "Read this line. ".repeat(250));
			await browser.click("[data-acp-send]");
			await browser.wait(
				`document.querySelectorAll('[data-acp-tool-card]').length===2 && document.querySelector('[data-acp-empty]')`,
			);
			// Allow the last streamed frame to settle before simulating a reader scrolling back.
			await browser.wait(`document.querySelector('[data-acp-transcript]').scrollTop>200`);
			await browser.evaluate(
				`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{document.querySelector('[data-acp-transcript]').scrollTop=0;resolve(true)})))`,
			);
			await browser.wait(`document.querySelector('[data-reading] [data-acp-composer]')?.offsetHeight===0`);
			const readingHeight = await browser.evaluate<number>(
				`document.querySelector('[data-acp-transcript]').clientHeight`,
			);
			console.log("ACP reading height", readingHeight);
			assert.ok(readingHeight > height);
			await browser.click('[aria-label="Show composer"]');
			await browser.wait(`document.activeElement===document.querySelector('${input}')`);
			await browser.type(input, "ASK_PERMISSION");
			await browser.click("[data-acp-send]");
			await browser.wait(`document.querySelector('[data-acp-permission-bar]')`);
			await browser.type(input, "queued note");
			await browser.click("[data-acp-send]");
			await browser.wait(`document.querySelector('[data-acp-queue]')`);
			await browser.click('[data-acp-permission-option="allow_once"]');
			await browser.wait(
				`!document.querySelector('[data-acp-queue]')&&document.querySelector('[data-acp-session-status="idle"]')&& Array.from(document.querySelectorAll('[data-acp-assistant-text]')).some(e=>e.textContent.includes('queued note'))`,
			);
			assert.equal(
				await browser.evaluate(
					`Array.from(document.querySelectorAll('[data-acp-turn="user"]')).filter(e=>e.textContent.includes('queued note')).length`,
				),
				1,
			);
			await browser.click('[aria-label="Composer tools"]');
			await browser.click("[data-acp-delegate]");
			await browser.type(input, "MOCK_DELEGATE unknown");
			await browser.click("[data-acp-send]");
			await browser.wait(`document.querySelector('[data-acp-proposal="launch"] button')?.disabled===true`);
			await browser.click('[data-acp-proposal="launch"] button:last-child');
			await browser.wait(
				`document.querySelector('[data-acp-session-status="idle"]')&&Array.from(document.querySelectorAll('[data-acp-assistant-text]')).some(e=>e.textContent.includes('Denied by user'))`,
			);
			await browser.size(DESKTOP);
			await page.open("/?app=ascend.app");
			await browser.click("main [data-providers-model-trigger]");
			await browser.click(`[data-picker-tab="acp:${providerId}"]`);
			await browser.click("[data-picker-acp]");
			const first = "[data-ascend-acp-composer] textarea";
			const msg = `ASK_PERMISSION First ${harness} ${"text ".repeat(16)}tail-marker`;
			await browser.type(first, msg);
			if (harness === "antigravity") {
				await browser.size(PHONE);
				for (const type of ["keyDown", "keyUp"])
					await browser.call("Input.dispatchKeyEvent", {
						type,
						key: "Enter",
						code: "Enter",
						windowsVirtualKeyCode: 13,
					});
			} else await browser.click('[data-ascend-acp-composer] button[type="submit"]');
			await browser.wait(`document.querySelector('[data-acp-permission-bar]')`);
			await browser.click('[data-acp-permission-option="allow_once"]');
			await browser.size(DESKTOP);
			await browser.wait(
				`document.querySelector('[data-acp-assistant-text]')?.textContent.includes('tail-marker')&&document.querySelector('[data-acp-session-status="idle"]')`,
			);
			assert.equal(await browser.evaluate(`document.querySelectorAll('[data-acp-turn="user"]').length`), 1);
			assert.ok(
				await browser.evaluate(
					`document.querySelector('[data-acp-turn="user"]').textContent.includes(${JSON.stringify(msg)})`,
				),
			);
		}
		await page.open("/?app=ascend.app&modal=pi.chrome.me/github");
		await browser.wait(`document.querySelector('[data-github-settings]')?.textContent.includes('1 repository')`);
		await browser.click("[data-github-settings] button:last-of-type");
		await browser.wait(`document.querySelector('[data-github-settings]')?.textContent.includes('Cleared.')`);
		const calls = readFileSync(log, "utf8").trim().split("\n");
		assert.equal(calls.length, 1);
		assert.match(calls[0], /^api --hostname github.com --method GET user\/repos/);
		assert.doesNotMatch(calls[0], /shop-portal|deploy-fix|Review/);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.pageErrors, []);
	} finally {
		process.env.PATH = original;
		await page.close(context);
		rmSync(folder, { recursive: true, force: true });
	}
});
