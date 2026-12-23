// npm run test:navigation starts a disposable Pi and browser profile. No account, model, or existing data needed.
import assert from "node:assert/strict";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context, type PluginName, type SessionId } from "@earendil-works/pi-roam/v1";
import { ControlPlugins } from "@earendil-works/pi-roam/v1/control";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Browser,
	DESKTOP,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { AscendApp, MyTriage } from "../contract.ts";

const rows = "aside [data-ascend-session]";
const row = (id: SessionId) => `aside [data-ascend-session="${id}"]`;
const size = 53; // Pi Roam 1.10 pages selections by 50.
const viewFilters = ":is([data-ascend-feed],[data-ascend-canvas]) [aria-label=Filters]";
const older = `[...document.querySelectorAll('aside button')].find(b => b.textContent === "Older sessions")`;

async function shortcut(browser: Browser, key: "z" | "u" | "c" | "f" | "b" | "h") {
	for (const type of ["keyDown", "keyUp"]) {
		await browser.call("Input.dispatchKeyEvent", {
			type,
			modifiers: key === "b" ? 9 : 1,
			code: `Key${key.toUpperCase()}`,
			key,
			windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0),
		});
	}
}

it("press warms one worker and A → B → A retains the paged rail and drafts with one frame per switch", async (t) => {
	// Load the suite root so Ascend can import its sibling contracts.
	const page = await openPage({ plugins: ["."], as: owner, viewport: DESKTOP, idleMs: 60_000 }, context);
	const { browser, server } = page;
	try {
		const store = await thingsStore(server.host, context);
		const by = { kind: "person", person: page.as.person } as const;
		for (let i = 0; i < size; i++) {
			await store.makeWorkspace(
				{ kind: SessionWorkspace.name, workspace: store.pi, name: `Session ${i}`, input: { model: null }, by },
				context,
			);
		}
		await (await server.client(page.as, context)).root(async (ctx) => {
			const control = await ctx.get(ControlPlugins, {});
			const answer = await control.switch({ plugins: ["canvas" as PluginName], on: true }, ctx);
			assert.equal(answer.kind, "delivered");
		}, context);
		await page.open(`/?app=${AscendApp}`);
		await browser.wait(older);
		const count = `document.querySelectorAll('${rows}').length`;
		const first = await browser.evaluate<number>(count);
		assert.ok(first > 0 && first <= size - 2);
		await browser.evaluate(`${older}.click()`);
		await browser.wait(`${count}===${size}`);
		const [a, b] = await browser.evaluate<SessionId[]>(
			`[...document.querySelectorAll('${rows}')].slice(-2).map(b=>b.dataset.ascendSession)`,
		);

		// A node from the loaded page detects even a transient list reset. Record new frames, including brief
		// intermediates that would be missed by checking the destination only after it settles.
		const top = await browser.evaluate<number>(`(() => {
			const rail = document.querySelector("aside");
			const tail = document.querySelector('${row(b)}');
			tail.scrollIntoView({ block: "center" });
			let list = tail.parentElement;
			while (list.scrollHeight <= list.clientHeight) list = list.parentElement;

			const main = document.querySelector("[data-ascend] main");
			const probe = window.probe = { rail, tail, list, frames: [], loading: 0, times: [] };
			let click;
			rail.addEventListener("click", e => {
				const row = e.target.closest("[data-ascend-session]");
				if (row) click = { at: performance.now(), id: row.dataset.ascendSession };
			}, true);
			new MutationObserver(records => {
				for (const record of records) for (const node of record.addedNodes) {
					if (node.nodeType !== 1) continue;
					const added = selector => node.matches(selector) ? node : node.querySelector(selector);
					const frame = added("[data-coding-session]");
					if (frame) probe.frames.push(frame.dataset.codingSession);
					if (added("[data-coding-frame-loading]")) probe.loading++;
				}
				if (click !== undefined && main.querySelector('[data-coding-session="' + click.id + '"] [data-message]')) {
					probe.times.push(Math.round(performance.now() - click.at));
					click = undefined;
				}
			}).observe(main, { childList: true, subtree: true });
			return list.scrollTop;
		})()`);
		assert.ok(top > 0);

		// Hold the pointer down without clicking. Only the requested session may start a worker.
		const start = (await browser.history()).index;
		assert.deepEqual(Object.keys(await server.workers(context)), []);
		const { x, y, width, height } = await browser.box(row(a));
		const point = { x: x + width / 2, y: y + height / 2, button: "left", clickCount: 1 };
		await browser.call("Input.dispatchMouseEvent", { ...point, type: "mousePressed", buttons: 1 });
		const deadline = Date.now() + 10_000;
		while (!(await server.workers(context))[a] && Date.now() < deadline) await delay(20);
		assert.deepEqual(Object.keys(await server.workers(context)), [a], "prehold on press, before click");
		assert.equal((await browser.history()).index, start);
		await browser.call("Input.dispatchMouseEvent", { ...point, type: "mouseReleased", buttons: 0 });

		const sequence = [a, b, a, b, a];
		for (const [index, id] of sequence.entries()) {
			if (index > 0) await browser.click(row(id));
			await browser.wait(`document.querySelector('main [data-coding-session="${id}"] [data-message]')`);
			const history = await browser.history();
			assert.equal(history.index, start + index + 1);
			assert.equal(new URL(history.urls[history.index]!).pathname, `/-/session/${id}`);
			assert.equal(await browser.evaluate(count), size, "older sessions disappeared");
			assert.equal(
				await browser.evaluate(`document.querySelector('${row(id)}')?.getAttribute('aria-current')`),
				"page",
			);
			assert.ok(await browser.evaluate("probe.rail.isConnected && probe.tail.isConnected"), "sidebar remounted");
			assert.equal(await browser.evaluate("probe.list.scrollTop"), top);
			assert.deepEqual(await browser.evaluate("probe.frames"), sequence.slice(0, index + 1));
			if (index === 1) await browser.evaluate("probe.loading=0");
			if (index >= 2) assert.equal(await browser.evaluate("probe.loading"), 0, "skeleton on a warm return");
			assert.equal(await browser.text("main [data-message]"), index > 0 && id === a ? "draft A" : "");
			if (index === 0) await browser.type("main [data-message]", "draft A");
		}
		const times = await browser.evaluate<number[]>("probe.times");
		assert.equal(times.length, sequence.length);
		t.diagnostic(`Click to composer DOM in ms (pressed A, cold B, warm A/B/A) ${times.join(", ")}`);
		// Zen hides the sidebar. The closed section and open tab should survive its return.
		const client = await server.client(page.as, context);
		await client.root(async (ctx) => {
			const mine = await ctx.get(MyTriage, {});
			await mine.set({ session: b, pinned: true, tab: true }, ctx);
		}, context);
		await browser.click("aside [data-category=pinned]");
		await shortcut(browser, "z");
		await browser.wait('document.querySelector("[data-ascend-zen]")');
		await shortcut(browser, "z");
		await browser.wait('document.querySelector("aside [data-category=pinned]")');
		assert.equal(
			await browser.evaluate('document.querySelector("aside [data-category=pinned]").getAttribute("aria-expanded")'),
			"false",
		);
		const collapsed = 'document.querySelector("aside").hidden';
		await shortcut(browser, "f");
		await browser.wait(`document.querySelector("[data-ascend-feed]") && ${collapsed}`);
		await shortcut(browser, "b");
		await browser.wait(`!${collapsed}`);
		assert.equal(
			await browser.evaluate(
				'probe.rail.isConnected && document.querySelector("aside [data-category=pinned]").getAttribute("aria-expanded")',
			),
			"false",
		);
		await browser.click('button[aria-label="Views and sessions"]');
		await browser.wait(collapsed);
		await shortcut(browser, "c");
		await browser.wait(`document.querySelectorAll("[data-ascend-card]").length===${size} && ${collapsed}`);
		await browser.click(viewFilters);
		await browser.type('[aria-label="Session filters"] [aria-label="Search sessions"]', "Session 42");
		await browser.wait('document.querySelectorAll("[data-ascend-card]").length===1');
		const selected = await browser.evaluate<string>(
			'document.querySelector("[data-ascend-card]").dataset.ascendCard',
		);
		await browser.click(viewFilters);
		await shortcut(browser, "f");
		await browser.wait(`document.querySelector("[data-ascend-feed-card]")?.dataset.ascendFeedCard==="${selected}"`);
		await browser.click(viewFilters);
		await browser.wait('document.querySelector("[data-ascend-filter-panel]")');
		await browser.evaluate(
			`[...document.querySelectorAll('[data-ascend-filter-panel] button')].find(b=>b.textContent==="Reset").click()`,
		);
		await browser.click(viewFilters);
		await browser.click('button[aria-label="Views and sessions"]');
		await browser.wait(`!${collapsed} && ${count}===${size - 1}`);
		// Change a status in Feed, then select a label in the rail and see the same card on Canvas.
		await browser.evaluate(
			`[...document.querySelectorAll('[data-ascend-feed] button')].find(b=>b.textContent==="Working").click()`,
		);
		await browser.wait(`${count}===0 && document.querySelector("[data-ascend-feed-empty]")`);
		await client.root(async (ctx) => {
			await (await ctx.get(MyTriage, {})).setLabels({ session: selected as SessionId, labels: ["Ship"] }, ctx);
		}, context);
		await browser.click("aside [data-ascend-filters]");
		await browser.click('[data-ascend-status="working"][aria-pressed="true"]');
		await browser.click('[data-ascend-multi="All labels"]');
		await browser.click('[aria-label="All labels"] button[aria-pressed="false"]');
		await browser.wait(
			`${count}===1 && document.querySelector("[data-ascend-feed-card]")?.dataset.ascendFeedCard==="${selected}"`,
		);
		await browser.click('[data-ascend-multi="All labels"]');
		await browser.click("aside [data-ascend-filters]");
		await shortcut(browser, "c");
		await browser.wait(
			`${collapsed} && document.querySelectorAll("[data-ascend-card]").length===1 && document.querySelector("[data-ascend-card]").dataset.ascendCard==="${selected}"`,
		);
		await shortcut(browser, "b");
		await browser.type('aside [aria-label="Search sessions"]', "Session 42");
		await shortcut(browser, "f");
		await browser.wait(
			`${count}===1 && document.querySelector("[data-ascend-feed-card]")?.dataset.ascendFeedCard==="${selected}"`,
		);
		await shortcut(browser, "h");
		await browser.wait(`document.querySelector("[data-ascend-home]") && !${collapsed}`);
		assert.equal(
			await browser.evaluate(`document.querySelector('aside [aria-label="Search sessions"]').value`),
			"Session 42",
		);
		await browser.click(`[data-ascend-tab="${b}"] button`);
		await browser.wait(`document.querySelector('main [data-coding-session="${b}"] [data-message]')`);
		await browser.leave();
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
		assert.deepEqual(server.pageErrors, []);
	} finally {
		await page.close(context);
	}
});

it("creates a private BTW, syncs context, clears the link and restores Feed selection", async () => {
	const page = await openPage(
		{ plugins: [".", TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP, idleMs: 60000 },
		context,
	);
	const { server, browser } = page;
	try {
		const store = await thingsStore(server.host, context);
		await testModelProvider(server, { workspace: store.pi, by: page.as, script: ["BTW answered"] }, context);
		const by = { kind: "person", person: page.as.person } as const;
		for (const name of ["A", "B"]) {
			await store.makeWorkspace(
				{ kind: SessionWorkspace.name, workspace: store.pi, name, input: { model: null }, by },
				context,
			);
		}
		await page.open(`/?app=${AscendApp}`);
		await browser.click(rows);
		await browser.click("[data-coding-add]");
		await browser.wait("document.querySelector('[data-coding-add-item]')");
		await browser.click('[data-coding-add-item="ascend.btw"]');
		const question = "[data-ascend-btw] textarea";
		await browser.wait(`document.querySelector('${question}')`);
		await browser.type(question, "Give me a quick check");
		await browser.click("[data-ascend-btw] button[type=submit]");
		await browser.wait(`document.querySelector('[data-ascend-btw]')?.innerText.includes("BTW answered")`);
		assert.equal(
			await browser.evaluate(`document.querySelectorAll('${rows}').length`),
			2,
			"BTW must stay out of the sidebar",
		);
		await browser.click('[data-ascend-btw] [title^="Pull latest"]');
		await browser.wait(`document.querySelector('[data-ascend-btw]')?.innerText.includes("Synced latest")`);
		await browser.evaluate(
			`[...document.querySelectorAll('[data-ascend-btw] button')].find(b=>b.textContent.includes("Clear / New")).click()`,
		);
		await browser.wait(`document.querySelector('${question}')`);
		await browser.click("[data-ascend-view=feed]");
		await browser.wait('document.querySelector("[data-ascend-feed]")');
		await browser.evaluate(
			`[...document.querySelectorAll('[data-ascend-feed] button')].find(b=>b.textContent==="All").click()`,
		);
		await browser.click("[data-ascend-feed-next]");
		await browser.wait(
			'document.querySelector("[data-ascend-feed-card]")?.dataset.ascendFeedCard === location.pathname.split("/").at(-1)',
		);
		const selected = await browser.evaluate<string>(
			'document.querySelector("[data-ascend-feed-card]").dataset.ascendFeedCard',
		);
		await shortcut(browser, "h");
		await browser.wait('document.querySelector("[data-ascend-home]")');
		await browser.click("[data-ascend-view=feed]");
		await browser.wait('document.querySelector("[data-ascend-feed-card]")');
		assert.equal(
			await browser.evaluate('document.querySelector("[data-ascend-feed-card]").dataset.ascendFeedCard'),
			selected,
		);
		await shortcut(browser, "u");
		const reportReady = `document.querySelector("[data-stats-sessions]") || document.querySelector("[data-stats-history]")?.innerText.includes("No responses in this range")`;
		await browser.wait(reportReady);
		await browser.evaluate(
			`[...document.querySelectorAll('[data-stats-history] button')].find(b=>b.textContent.includes('7 days')).click()`,
		);
		await browser.wait(reportReady);
		await browser.leave();
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
		assert.deepEqual(server.pageErrors, []);
	} finally {
		await page.close(context);
	}
});
