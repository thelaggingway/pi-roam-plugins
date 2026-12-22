// Ascend end to end: everything reached from one window without its address leaving it, the five designs, Views by
// search and key, a session from a list and from Stats, Zen, the phone.
import assert from "node:assert/strict";
import { BASE, open, pickModel, SHOTS } from "./lib.mjs";

const { browser, page, errors } = await open({ width: 1600, height: 950 });
const shell = page.locator("[data-ascend]");
const title = page.locator("[data-ascend-title]");
await page.goto(`${BASE}/?app=yash.ascend.app`);
await page.locator("[data-ascend-home]").waitFor();
await page.waitForTimeout(1500);
await page.screenshot({ path: `${SHOTS}ascend-home.png` });
assert.equal(await page.getByText("You aren't in this workspace").count(), 0, "a session starts from Home");
let loads = 0;
page.on("load", () => loads++);

// Every view from the sidebar, in the same window.
for (const [id, mark] of [["stats", "[data-stats-history]"], ["amp", "[data-amp-threads]"], ["capy", "[data-capy-threads]"], ["instabox", "[data-instabox-machines]"]]) {
	// The planes stand behind "more views" until one shows.
	if ((await page.locator(`nav [data-ascend-view=${id}]`).count()) === 0)
		await page.getByRole("button", { name: /more views/ }).click();
	await page.locator(`nav [data-ascend-view=${id}]`).click();
	await page.locator(mark).waitFor();
	assert.equal(await shell.getAttribute("data-ascend"), id);
	assert.ok(page.url().includes(`/-/${id}`), page.url());
	await page.waitForTimeout(700);
	await page.screenshot({ path: `${SHOTS}ascend-view-${id}.png` });
}
await page.locator("[data-instabox-machine]").first().getByRole("button").first().click();
await page.locator("[data-instabox-detail]").waitFor();
assert.match(page.url(), /-\/instabox\/machines\/m_demo/);
await page.goBack();
await page.locator("[data-instabox-machines]").waitFor();

await page.getByRole("button", { name: "Fewer views" }).click();

// A session from Stats opens here, and Back returns to Stats.
await page.keyboard.press("Alt+u");
await page.locator("[data-stats-sessions] a").first().click();
await page.locator("[data-stats-chip]").waitFor();
assert.equal(await shell.getAttribute("data-ascend"), "session");
await page.waitForTimeout(900);
await page.screenshot({ path: `${SHOTS}ascend-session.png` });
await page.goBack();
await page.locator("[data-stats-history]").waitFor();

// Views: searched, opened with Enter.
await page.locator("header [data-ascend-views]").click();
await page.locator("[data-ascend-directory]").waitFor();
await page.waitForTimeout(400);
await page.screenshot({ path: `${SHOTS}ascend-views-directory.png` });
await page.getByLabel("Search views and pages").fill("captains");
await page.keyboard.press("Enter");
await page.locator("[data-capy-threads]").waitFor();
await page.keyboard.press("Alt+h");
await page.locator("[data-ascend-home]").waitFor();

// The five designs, then a mix; kept over a reload.
for (const design of ["vista", "traverse", "drift", "horizon", "ridge"]) {
	await page.locator("[data-ascend-layout-menu]").click();
	await page.locator(`[data-ascend-design=${design}]`).click();
	await page.locator(`[data-design=${design}]`).waitFor();
	if (design === "vista") {
		await page.waitForTimeout(400);
		await page.screenshot({ path: `${SHOTS}ascend-layout-menu.png` });
	}
	await page.keyboard.press("Escape");
	await page.waitForTimeout(700);
	await page.screenshot({ path: `${SHOTS}ascend-${design}.png` });
	if (design === "traverse") {
		await page.getByRole("button", { name: "Write tests" }).click();
		assert.match(await page.locator("[role=textbox][data-message]").innerText(), /Write tests for/);
		await page.keyboard.press("Control+a");
		await page.keyboard.press("Delete");
	}
}
await page.locator("[data-ascend-layout-menu]").click();
await page.locator("[data-ascend-mix=home]").selectOption("vista");
await page.waitForTimeout(600);
await page.reload();
await page.locator("[data-design=ridge] [data-home=vista]").waitFor();
await page.locator("[data-ascend-layout-menu]").click();
await page.locator("[data-ascend-design=ridge]").click();
await page.keyboard.press("Escape");

// A real session, from Home's composer to its answer, without leaving the window.
await pickModel(page, "Coralbricks/deepseek-v4.1-flash");
await page.locator("[role=textbox][data-message]").click();
await page.keyboard.type("Reply with exactly: Ascend works");
await page.keyboard.press("Enter");
await page.locator("[data-stats-chip]").waitFor({ timeout: 60_000 });
assert.equal(await shell.getAttribute("data-ascend"), "session");
await page.waitForFunction(() => /\d tok\/s/.test(document.querySelector("[data-stats-chip=idle]")?.textContent ?? ""), null, { timeout: 60_000 });
assert.ok((await page.getByText("Ascend works", { exact: true }).count()) >= 1);
await page.waitForTimeout(800);
await page.screenshot({ path: `${SHOTS}ascend-session.png` });
await page.keyboard.press("Alt+z");
await page.locator("[data-ascend-zen]").waitFor();
await page.getByRole("button", { name: "Exit Zen" }).click();
await page.getByRole("button", { name: "Settings" }).last().click();
await title.getByText("Settings").waitFor();
await page.waitForTimeout(800);
await page.screenshot({ path: `${SHOTS}ascend-settings.png` });
assert.ok(loads <= 1, `one page load for the reload, saw ${loads}`);
assert.deepEqual(errors, []);
await browser.close();

const dark = await open({ width: 1600, height: 950, scheme: "dark" });
await dark.page.goto(`${BASE}/?app=yash.ascend.app`);
await dark.page.locator("[data-ascend-home]").waitFor();
await dark.page.waitForTimeout(1500);
await dark.page.screenshot({ path: `${SHOTS}ascend-dark.png` });
await dark.browser.close();

const phone = await open({ width: 390, height: 844 });
await phone.page.goto(`${BASE}/?app=yash.ascend.app`);
await phone.page.locator("[data-ascend-bar]").waitFor();
await phone.page.waitForTimeout(1200);
await phone.page.screenshot({ path: `${SHOTS}ascend-phone.png` });
await phone.page.getByRole("button", { name: "Views and sessions" }).click();
await phone.page.locator("[data-ascend-session]").first().waitFor();
await phone.page.waitForTimeout(600);
await phone.page.screenshot({ path: `${SHOTS}ascend-phone-sidebar.png` });
const [popup, row] = await Promise.all(["[aria-label=Ascend]:has([data-side])", "[data-side] [data-ascend-session]"].map((at) => phone.page.locator(at).first().boundingBox()));
assert.ok(row.x + row.width <= popup.x + popup.width, "the sidebar's rows fit in it");
await phone.page.locator("[data-ascend-view=instabox]").last().click();
await phone.page.locator("[data-instabox-machines]").waitFor();
await phone.page.locator("[data-ascend-bar] [data-ascend-views]").click();
await phone.page.locator("[data-ascend-directory]").waitFor();
await phone.page.waitForTimeout(500);
await phone.page.screenshot({ path: `${SHOTS}ascend-phone-views.png` });
assert.equal(await phone.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
assert.deepEqual(phone.errors, []);
console.log("ascend: ok");
await phone.browser.close();
