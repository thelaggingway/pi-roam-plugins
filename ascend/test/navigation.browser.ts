// npm run test:navigation starts a disposable Pi and browser profile. No account, model, or existing data needed.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
	BACKGROUND_CONTEXT as context,
	type PluginName,
	type SessionId,
	sessionOf,
	until,
} from "@earendil-works/pi-roam/v1";
import { ControlPlugins } from "@earendil-works/pi-roam/v1/control";
import { setRowFacts, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Browser,
	DESKTOP,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { SessionStats, StatsRecorder } from "../../stats/contract.ts";
import { speed } from "../../stats/format.ts";
import { recordedRow } from "../../stats/test/response.ts";
import { AscendApp, MyTriage } from "../contract.ts";
import { MANAGED_APPEARANCE_VARS } from "../look.ts";
import { PullList, PullRecorder } from "../pulls-contract.ts";

const home = "[data-ascend-home-button]";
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
		await browser.size({ ...DESKTOP, width: 1024 });
		await browser.wait(collapsed);
		await shortcut(browser, "b");
		await browser.wait(`!${collapsed}`);
		await browser.click('button[aria-label="Views and sessions"]');
		await browser.wait(collapsed);
		await browser.size({ ...DESKTOP, width: 1025 });
		await browser.wait(`innerWidth===1025 && !${collapsed}`);
		await browser.size({ ...DESKTOP, width: 1024 });
		await browser.wait(collapsed);
		await browser.click(home);
		await browser.wait(`document.querySelector('[data-ascend-home-button][aria-current=page]') && ${collapsed}`);
		await browser.size(DESKTOP);
		await browser.wait(`!${collapsed} && probe.rail.isConnected && ${count}===${size - 1}`);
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
		assert.ok(await browser.evaluate('document.querySelector("[data-ascend-home-button]").checkVisibility()'));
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
		await browser.click(home);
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
		{ plugins: [".", TEST_MODEL_PROVIDER], as: owner, viewport: { ...DESKTOP, width: 1440 }, idleMs: 60000 },
		context,
	);
	const { server, browser } = page;
	try {
		const store = await thingsStore(server.host, context);
		await testModelProvider(server, { workspace: store.pi, by: page.as, script: ["BTW answered"] }, context);
		const by = { kind: "person", person: page.as.person } as const;
		for (const name of ["Long project name for the mobile layout check with more words than fit on one line", "B"]) {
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
		await browser.wait(
			'document.querySelector("[data-ascend-btw] [data-message]") && document.querySelector("[data-ascend-btw] [data-transcript-answer-foot]")',
		);
		const composer = "[data-ascend-btw] [data-message]";
		const box = await browser.box(composer);
		assert.ok(box.height > 0 && box.y > 0 && box.y + box.height <= 900, JSON.stringify(box));
		await browser.click(composer);
		const details = await browser.evaluate<{ session: SessionId; at: number }>(`(() => {
			const pane = document.querySelector("[data-ascend-btw]");
			const time = pane.querySelector("[data-transcript-answer-foot] time");
			return { session: pane.dataset.ascendBtw, at: Date.parse(time.dateTime) };
		})()`);
		const response = await server.host.root(async (root) => {
			const stats = await root.get(SessionStats, { session: details.session });
			const list = await until(stats.responses, (value) => value.rows.length > 0, root);
			return list.rows[0]!;
		}, context);
		assert.equal(response.at, details.at);
		// Simulate a measured first round of this same turn. Faux's final response can take zero ms.
		const recorder = await server.client({ kind: "worker", session: details.session }, context);
		await recorder.root(async (ctx) => {
			await (await ctx.get(StatsRecorder, { session: details.session })).record(
				recordedRow(details.session, details.at - 1, "measured", { turn: response.turn, ttftMs: 800, output: 168 }),
				ctx,
			);
		}, context);
		const rate = speed(
			((168 + (response.durationMs > 0 ? response.output : 0)) * 1000) / (2000 + response.durationMs),
		);
		await browser.wait(
			`document.querySelector("[data-ascend-btw] [data-stats-answer]")?.textContent.includes("0.8s TTFT · ${rate}")`,
		);
		assert.ok(
			await browser.evaluate(
				'!!document.querySelector("[data-ascend-btw] [data-transcript-answer-foot] time") && !!document.querySelector("[data-ascend-btw] [data-transcript-quote]")',
			),
		);
		await browser.click("[data-ascend-btw] [data-stats-chip]");
		await browser.wait(`document.querySelector("[data-stats-context-popover]")?.innerText.includes("${rate}")`);
		assert.ok(
			await browser.evaluate(
				'document.querySelector("[data-stats-context-popover]").innerText.includes("Session avg TTFT")',
			),
		);
		await browser.click("[data-ascend-btw] [data-stats-chip]");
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
		await browser.size(PHONE);
		await browser.wait('innerWidth===390 && document.querySelector("[data-ascend-feed-card]")');
		const title = await browser.box("[data-feed-title]");
		assert.ok(title.width > 200, JSON.stringify(title));
		assert.ok(
			await browser.evaluate(`(() => {
			const page = document.querySelector("[data-feed-paging]");
			const boxes = [...page.children].map(el => el.getBoundingClientRect());
			const middle = b => b.y + b.height / 2;
			return boxes.length === 3 && boxes.every(b =>
				b.left >= 0 && b.right <= innerWidth && Math.abs(middle(b) - middle(boxes[0])) < 1
			);
		})()`),
			"Feed count and both arrows should be on one visible line",
		);
		await browser.click(home);
		await browser.wait('document.querySelector("[data-ascend-home]")');
		await browser.size(DESKTOP);
		await shortcut(browser, "u");
		const reportReady = `document.querySelector("[data-stats-sessions]") || document.querySelector("[data-stats-history]")?.innerText.includes("No responses in this range")`;
		await browser.wait(reportReady);
		await browser.evaluate(
			`[...document.querySelectorAll('[data-stats-history] button')].find(b=>b.textContent.includes('7 days')).click()`,
		);
		await browser.wait(reportReady);
		await browser.click(home);
		await browser.wait('document.querySelector("[data-ascend-home]")');
		await browser.leave();
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
		assert.deepEqual(server.pageErrors, []);
	} finally {
		await page.close(context);
	}
});

it("launches Ascend in the free Home tile slot and triages a row without navigating or starting a worker", async () => {
	const page = await openPage(
		{ plugins: [".", TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP, idleMs: 60000 },
		context,
	);
	const { browser, server } = page;
	const path = process.env.PATH;
	const bin = await mkdtemp(join(process.cwd(), ".test-gh-"));
	try {
		const client = await server.client(page.as, context);
		// Pi 1.10 has just one external tile. Its built-in onboarding takes precedence when enabled.
		await client.root(async (root) => {
			const c = await root.get(ControlPlugins, {});
			assert.equal(
				(await c.switch({ plugins: ["pi.onboarding" as PluginName], on: false }, root)).kind,
				"delivered",
			);
		}, context);
		const store = await thingsStore(server.host, context);
		await testModelProvider(server, { workspace: store.pi, by: page.as }, context);
		const session = sessionOf(
			await store.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					workspace: store.pi,
					name: "Triage",
					input: { model: null },
					by: { kind: "person", person: page.as.person },
				},
				context,
			),
		);
		const target = row(session);
		const action = (name: string) => `${target} ~ span button[aria-label="${name}"]`;
		const hover = async () => {
			await browser.wait(`document.querySelector('${target}')`);
			const box = await browser.box(target);
			await browser.call("Input.dispatchMouseEvent", {
				type: "mouseMoved",
				x: box.x + 12,
				y: box.y + box.height / 2,
			});
		};
		await page.open("/?app=pi.home.app");
		await browser.wait('document.body.innerText.includes("Ascend")');
		await browser.evaluate(
			`[...document.querySelectorAll("button")].find(b=>b.innerText.includes("Ascend")).click()`,
		);
		await browser.wait(`document.querySelector('${target}')`);
		const start = (await browser.history()).index;
		assert.equal(await browser.evaluate(`document.querySelector('${action("Settle")}').checkVisibility()`), false);
		await browser.evaluate(`document.querySelector('${target}').focus()`);
		assert.equal(await browser.evaluate(`document.querySelector('${action("Snooze")}').checkVisibility()`), true);
		await browser.evaluate(`document.querySelector('${target}').blur()`);
		await hover();
		await browser.click(action("Settle"));
		await browser.click("aside [data-category=settled]");
		await hover();
		await browser.click(action("Unsettle"));
		await browser.wait('!document.querySelector("aside [data-category=settled]")');
		await hover();
		await browser.click(action("Snooze"));
		await browser.click("[data-ascend-snooze] [role=menuitem]");
		await browser.wait(`document.querySelector("aside [data-category=settled]")`);
		await hover();
		await browser.click(action("Wake"));
		await browser.wait('!document.querySelector("aside [data-category=settled]")');
		const attention = (attention: "working" | "failed" | "none") =>
			server.host.root(
				async (ctx) => setRowFacts(await ctx.get(Things, {}), SessionWorkspace, { row: session, attention }, ctx),
				context,
			);
		await attention("working");
		await browser.wait(`document.querySelector('${target}[data-state=working]')`);
		await hover();
		assert.equal(await browser.evaluate(`document.querySelector('${action("Settle")}')===null`), true);
		await browser.click(action("Snooze"));
		await browser.click("[data-ascend-snooze] [role=menuitem]");
		await browser.wait('document.querySelector("aside [data-category=settled]")');
		await attention("none");
		await attention("failed");
		await browser.wait(
			`!document.querySelector("aside [data-category=settled]") && document.querySelector('${target}[data-state=failed]')`,
		);
		await attention("none");
		await browser.wait(`document.querySelector('${target}[data-state=quiet]')`);
		assert.deepEqual(Object.keys(await server.workers(context)), []);
		// A disposable local gh. No credentials, requests to GitHub or VM machine lookups.
		await writeFile(
			join(bin, "gh"),
			`#!/bin/sh
if [ "$1" = auth ]; then exit 0; fi
echo '{"state":"OPEN","title":"Test pull","isDraft":false}'
`,
			{ mode: 0o755 },
		);
		process.env.PATH = bin;
		const url = "https://github.com/example-org/demo/pull/142";
		const worker = await server.client({ kind: "worker", session }, context);
		const record = (changed: boolean) =>
			worker.root(async (ctx) => (await ctx.get(PullRecorder, {})).record({ urls: [url], changed }, ctx), context);
		const cached = () =>
			client.root(
				async (ctx) => (await (await ctx.get(PullList, {})).list({ sessions: [session] }, ctx)).rows[0]!,
				context,
			);
		await shortcut(browser, "b");
		await browser.wait("document.querySelector('aside').hidden");
		await record(false);
		await browser.wait('document.querySelector("aside [data-ascend-pull]")');
		assert.equal((await cached()).checkedAt, 0);
		await shortcut(browser, "b");
		await browser.wait(`document.querySelector('aside a[data-ascend-pull=open]')?.title.includes("Test pull")`);
		const link = await browser.evaluate(
			`(()=>{const a=document.querySelector("aside a[data-ascend-pull]");return [a.href,a.rel,a.target,a.textContent]})()`,
		);
		assert.deepEqual(link, [url, "noopener noreferrer", "_blank", "#142"]);
		await writeFile(
			join(bin, "gh"),
			`#!/bin/sh
echo '{"state":"MERGED","title":"Shipped","isDraft":false}'
`,
		);
		// An unqualified merge can be silent. Only invalidate this already-linked PR.
		await worker.root(
			async (ctx) => (await ctx.get(PullRecorder, {})).record({ urls: [], number: 142, changed: true }, ctx),
			context,
		);
		await browser.wait(`document.querySelector("aside [data-ascend-pull=merged]")`);
		const merged = await cached();
		await record(true);
		await client.root(async (ctx) => (await ctx.get(PullList, {})).refresh({ session, url }, ctx), context);
		assert.deepEqual(await cached(), merged);
		assert.equal((await browser.history()).index, start);
		await browser.leave();
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
		assert.deepEqual(server.pageErrors, []);
	} finally {
		process.env.PATH = path;
		await rm(bin, { recursive: true, force: true });
		await page.close(context);
	}
});

it("Appearance filters themes, applies imported syntax colors and removes overrides on reset", async () => {
	const page = await openPage({ plugins: ["."], as: owner, viewport: DESKTOP, idleMs: 60_000 }, context);
	const { browser } = page;
	try {
		await page.open(`/?app=${AscendApp}&modal=pi.chrome.me/appearance`);
		const root = 'document.querySelector("[data-ascend-appearance]")';
		await browser.wait(root);
		const click = async (label: string) =>
			browser.evaluate(
				`[...${root}.querySelectorAll("button")].find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`,
			);
		await click("Dense · 13");
		await browser.wait(`document.querySelector('[data-chat-density="dense"]')`);
		await browser.type('[aria-label="Search theme presets"]', "dracula");
		await browser.wait(`${root}.querySelectorAll("[data-ascend-palette]").length===1`);
		await click("Import theme");
		await browser.type(
			"[data-ascend-appearance] textarea",
			'background = "#111111"\nforeground = "#ffffff"\ncolor5 = "#bd93f9"',
		);
		await click("Apply imported theme");
		const keyword = 'document.documentElement.style.getPropertyValue("--semantic-color-text-code-keyword")';
		await browser.wait(`${keyword}.includes("#bd93f9")`);
		await browser.click('[data-ascend-palette="dracula"]');
		await browser.wait(
			`!${root}.textContent.includes("Clear imported theme") && ${keyword}.startsWith("light-dark(")`,
		);
		await click("Reset all");
		await browser.wait(`document.querySelector('[data-chat-density="compact"]')`);
		await browser.wait(
			`${JSON.stringify(MANAGED_APPEARANCE_VARS)}.every(key=>!document.documentElement.style.getPropertyValue(key))`,
		);
	} finally {
		await page.close(context);
	}
});

it("desktop sidebar resizes live, persists, clamps, toggles and resets", async () => {
	const page = await openPage(
		{ plugins: ["."], as: owner, viewport: { ...DESKTOP, width: 1280 }, idleMs: 60000 },
		context,
	);
	const { browser } = page;
	try {
		await page.open(`/?app=${AscendApp}`);
		const divider = '[aria-label="Resize sidebar"]';
		const handle = `document.querySelector('${divider}')`;
		const width = (n: number) =>
			browser.wait(
				`${handle}?.getAttribute("aria-valuenow")==="${n}" && document.querySelector("aside").offsetWidth===${n}`,
			);
		const mouse = (type: string, x: number, clickCount = 1) =>
			browser.call("Input.dispatchMouseEvent", {
				type,
				x,
				y: 200,
				button: "left",
				buttons: type === "mouseReleased" ? 0 : 1,
				clickCount,
			});
		await width(257);
		await mouse("mousePressed", 257);
		await mouse("mouseMoved", 90);
		await width(220);
		await mouse("mouseMoved", 700);
		await width(460);
		await mouse("mouseMoved", 350);
		await width(350);
		await mouse("mouseReleased", 350);
		await browser.reload();
		await width(350);
		await browser.evaluate("void(window.originalSide=document.querySelector('aside'))");
		await shortcut(browser, "b");
		await browser.wait(`originalSide.hidden && !${handle}`);
		await shortcut(browser, "b");
		await width(350);
		assert.ok(await browser.evaluate("originalSide===document.querySelector('aside')"));
		for (const count of [1, 2]) {
			await mouse("mousePressed", 350, count);
			await mouse("mouseReleased", 350, count);
		}
		await width(257);
		await browser.evaluate(`${handle}.focus()`);
		for (const type of ["keyDown", "keyUp"])
			await browser.call("Input.dispatchKeyEvent", {
				type,
				key: "ArrowRight",
				code: "ArrowRight",
				windowsVirtualKeyCode: 39,
			});
		await width(273);
		await browser.size({ ...DESKTOP, width: 1024 });
		await browser.wait(`originalSide.hidden && !${handle}`);
		await browser.size({ ...DESKTOP, width: 1280 });
		await width(273);
	} finally {
		await page.close(context);
	}
});

it("mobile sidebar: edge swipe, thread long press, dismiss and swipe back", async () => {
	const page = await openPage({ plugins: ["."], as: owner, viewport: PHONE }, context);
	const { browser, server } = page;
	try {
		const store = await thingsStore(server.host, context);
		await store.makeWorkspace(
			{
				kind: SessionWorkspace.name,
				workspace: store.pi,
				name: "Touch test",
				input: { model: null },
				by: { kind: "person", person: page.as.person },
			},
			context,
		);
		await page.open(`/?app=${AscendApp}`);
		await browser.wait('document.querySelector("[data-ascend-home]")');
		const touch = (type: string, x = 0, y = 0) =>
			browser.call("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
		async function swipe(from: number, to: number, y: number) {
			await touch("touchStart", from, y);
			for (let i = 1; i <= 8; i++) {
				await delay(20);
				await touch("touchMove", from + ((to - from) * i) / 8, y);
			}
			await touch("touchEnd");
		}
		await swipe(28, 221, 320);
		await browser.wait(`document.querySelector('${rows}')`);
		await delay(400);
		const { y, height } = await browser.box(rows);
		const mid = y + height / 2;
		await touch("touchStart", 120, mid);
		await delay(750);
		await touch("touchEnd");
		await browser.wait(`document.querySelector('[data-ascend-menu]')?.innerText.includes('Rename')`);
		assert.equal(await browser.evaluate('document.querySelector("[data-ascend]").dataset.ascend'), "home");
		await delay(400);
		await touch("touchStart", 380, 460);
		await touch("touchEnd");
		await browser.wait(`!document.querySelector('[data-ascend-menu]')`);
		await swipe(240, 45, mid);
		await browser.wait(`!document.querySelector('${rows}')`);
	} finally {
		await page.close(context);
	}
});

it("phone thread title restores navigation and the mounted draft", async () => {
	const page = await openPage({ plugins: ["."], as: owner, viewport: PHONE }, context);
	const { server, browser } = page;
	try {
		const store = await thingsStore(server.host, context);
		const id = await store.makeWorkspace(
			{
				kind: SessionWorkspace.name,
				workspace: store.pi,
				name: "Phone reading",
				input: { model: null },
				by: { kind: "person", person: page.as.person },
			},
			context,
		);
		await page.open(`/-/session/${id}?app=${AscendApp}`);
		await browser.wait('document.querySelector("[data-condensed] [data-message]")');
		await browser.evaluate(
			`window.savedEditor=document.querySelector('[data-message]');window.savedEditor.focus();document.execCommand('insertText',false,'keep me')`,
		);
		await browser.click('[aria-label="Show thread controls"]');
		await browser.wait('document.querySelector("[data-coding-session-header]")?.offsetHeight > 0');
		await browser.click('[aria-label="Collapse thread controls"]');
		await browser.wait('document.querySelector("[data-condensed]")');
		assert.equal(
			await browser.evaluate(
				`window.savedEditor===document.querySelector('[data-message]') && window.savedEditor.innerText.includes('keep me')`,
			),
			true,
		);
	} finally {
		await page.close(context);
	}
});

it("edits smart label descriptions without enabling external requests", async () => {
	const page = await openPage({ plugins: ["."], as: owner, viewport: DESKTOP }, context);
	const { server, browser } = page;
	try {
		const store = await thingsStore(server.host, context);
		await store.makeWorkspace(
			{
				kind: SessionWorkspace.name,
				workspace: store.pi,
				name: "Label test",
				input: { model: null },
				by: { kind: "person", person: page.as.person },
			},
			context,
		);
		await page.open(`/?app=${AscendApp}`);
		await browser.wait(`document.querySelector('${rows}')`);
		await browser.evaluate(
			`document.querySelector('${rows}').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:100,clientY:250}))`,
		);
		const press = async (selector: string, label: string) => {
			const match = `[...document.querySelectorAll('${selector}')].find(x=>x.innerText.trim().startsWith('${label}'))`;
			await browser.wait(match);
			await browser.evaluate(`${match}.click()`);
		};
		await press("[data-ascend-menu] [role=menuitem]", "Labels");
		await press("[data-ascend-labels] button", "Smart titles");
		await browser.wait(`document.querySelector('[data-ascend-smart] textarea')`);
		assert.equal(
			await browser.evaluate(
				`document.querySelectorAll('[data-ascend-smart] select[aria-label="Label rules"] option').length`,
			),
			37,
		);
		const toggles = `[...document.querySelectorAll('[data-ascend-smart] input[type=checkbox]')].slice(0,3)`;
		await browser.evaluate(`${toggles}.forEach(t=>t.click())`);
		await browser.wait(`document.querySelector('[data-ascend-smart]')?.innerText.includes('Save & review')`);
		assert.equal(
			await browser.evaluate(`document.querySelector('[data-ascend-smart] button[type=submit]').disabled`),
			false,
		);
		await browser.evaluate(`${toggles}.forEach(t=>t.click())`);
		await browser.type("[data-ascend-smart] textarea", "New criterion");
		await press("[data-ascend-smart] button", "Save settings");
		await browser.wait(`document.querySelector('[data-ascend-labels]')`);
		await (await server.client(page.as, context)).root(async (ctx) => {
			const settings = JSON.parse((await ctx.get(MyTriage, {})).smart.value);
			assert.equal(settings.titles, false);
			assert.equal(settings.labels, false);
			assert.match(settings.rules[0].description, /New criterion/);
		}, context);
		await press("[data-ascend-labels] button", "Smart titles");
		// Pi-only automation needs neither a provisioning preset nor an extra session.
		await browser.evaluate(`${toggles}[1].click()`);
		await press("[data-ascend-smart] button", "Save settings");
		await browser.wait(`document.querySelector('[data-ascend-labels]')`);
		await (await server.client(page.as, context)).root(async (ctx) => {
			const settings = JSON.parse((await ctx.get(MyTriage, {})).smart.value);
			assert.equal(settings.labels, true);
			assert.ok(!settings.engine);
		}, context);
		assert.deepEqual(Object.keys(await server.workers(context)), []);
		await press("[data-ascend-labels] button", "Smart titles");
		await press("[data-ascend-smart] button", "Review existing sessions");
		await browser.wait(`document.querySelector('[data-ascend-history]')?.innerText.includes('Label test')`);
		await browser.click("[data-ascend-history] input[type=checkbox]");
		await press("[data-ascend-history] button", "Select page");
		const pickWorker = async (index: number) =>
			browser.evaluate(
				`(()=>{const s=document.querySelector('[aria-label="Preview worker"]');s.selectedIndex=${index};s.dispatchEvent(new Event('change',{bubbles:true}));})()`,
			);
		await pickWorker(1);
		await press("[data-ascend-history] button", "Send for preview");
		await browser.wait(
			`document.querySelector('[data-ascend-history] [role=alert]')?.innerText.includes('selection is preserved')`,
		);
		assert.equal(
			await browser.evaluate(
				`document.querySelector('[data-ascend-history] input[aria-label="Select Label test"]').checked`,
			),
			true,
		);
		await pickWorker(0);
		await press("[data-ascend-history] button", "Send for preview");
		await browser.wait(
			`document.querySelector('[data-ascend-history]')?.innerText.includes('No completed exchange')`,
		);
		await browser.wait(`document.querySelector('[data-ascend-history]')?.innerText.includes('No change to apply')`);
		assert.equal(
			await browser.evaluate(`document.querySelectorAll('[data-ascend-history] input[type=checkbox]').length`),
			0,
		);
	} finally {
		await page.close(context);
	}
});

it("keeps the sidebar filter on reload until Reset", async () => {
	const page = await openPage({ plugins: ["."], as: owner, viewport: DESKTOP, idleMs: 60000 }, context);
	const { browser } = page;
	const filters = "aside [data-ascend-filters]";
	const search = 'aside [aria-label="Search sessions"]';
	const working = '[data-ascend-status="working"]';
	try {
		await page.open(`/?app=${AscendApp}`);
		await browser.type(search, "filter-test");
		await browser.click(filters);
		await browser.click(working);
		await browser.wait(`document.querySelector('${working}')?.getAttribute('aria-pressed')==='true'`);
		await browser.reload();
		await browser.wait(`document.querySelector('${search}')?.value==='filter-test'`);
		await browser.click(filters);
		await browser.wait(`document.querySelector('${working}')?.getAttribute('aria-pressed')==='true'`);
		await browser.evaluate(
			`[...document.querySelectorAll('[data-ascend-filter-panel] button')].find(b=>b.textContent==='Reset').click()`,
		);
		await browser.wait(`document.querySelector('${search}')?.value===''`);
		await browser.reload();
		await browser.click(filters);
		await browser.wait(
			`document.querySelector('${working}')?.getAttribute('aria-pressed')==='false' && document.querySelector('${search}')?.value===''`,
		);
	} finally {
		await page.close(context);
	}
});

it("Home, New and nested New expose passive dedicated and shared VM placement", async () => {
	const page = await openPage({ plugins: ["."], as: owner, viewport: DESKTOP, idleMs: 60000 }, context);
	const { server, browser } = page;
	try {
		const store = await thingsStore(server.host, context);
		const id = await store.makeWorkspace(
			{
				kind: SessionWorkspace.name,
				workspace: store.pi,
				name: "VM parent",
				input: { model: null },
				by: { kind: "person", person: page.as.person },
			},
			context,
		);
		await (await server.client(page.as, context)).root(async (ctx) => {
			const control = await ctx.get(ControlPlugins, {});
			await control.switch({ plugins: ["fleet.instabox" as PluginName], on: true }, ctx);
		}, context);
		for (const route of ["/", "/-/new", `/-/new/${id}`]) {
			await page.open(`${route}?app=${AscendApp}`);
			await browser.wait(`document.querySelector('[data-ascend-new-instabox]:enabled')`);
			if (route.endsWith(id))
				await browser.wait(`document.querySelector('main').textContent.includes('nested under VM parent')`);
			await browser.click("[data-ascend-new-instabox]");
			const target = `document.querySelector('[aria-label="InstaBox target"]')`;
			await browser.wait(`${target}?.value==='new'`);
			await browser.evaluate(
				`{const el=${target};el.value='shared';el.dispatchEvent(new Event('change',{bubbles:true}))}`,
			);
			await browser.wait(
				`document.querySelector('[data-ascend-instabox-composer] input')?.value==='/data/workspace'`,
			);
			assert.ok(
				await browser.evaluate(
					`document.querySelector('[data-ascend-instabox-composer]').textContent.includes('snapshot')`,
				),
			);
		}
	} finally {
		await page.close(context);
	}
});
