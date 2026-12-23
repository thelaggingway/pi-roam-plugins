// npm run test:navigation starts a disposable Pi and browser profile. No account, model, or existing data needed.
import assert from "node:assert/strict";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { DESKTOP, openPage, owner, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { AscendApp } from "../contract.ts";

const rows = "aside [data-ascend-session]";
const row = (id: SessionId) => `aside [data-ascend-session="${id}"]`;
const size = 53; // Pi Roam 1.10 pages selections by 50.
const older = `[...document.querySelectorAll('aside button')].find(b => b.textContent === "Older sessions")`;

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
		await browser.leave();
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
		assert.deepEqual(server.pageErrors, []);
	} finally {
		await page.close(context);
	}
});
