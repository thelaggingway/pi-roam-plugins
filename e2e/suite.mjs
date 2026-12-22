// Stats end to end on the real sessions: the chip in Pi's own composer, the breakdown of its turns, the history's
// charts.
import assert from "node:assert/strict";
import { BASE, open, SHOTS } from "./lib.mjs";

const { browser, page, errors } = await open();
await page.goto(`${BASE}/?app=pi.coding.app`);
await page.getByRole("link", { name: /^Look at the files/ }).or(page.getByText(/^Look at the files/)).first().click();
const chip = page.locator("[data-stats-chip]");
await chip.waitFor();
await chip.click();
await page.locator("[data-stats-turn='3']").waitFor();
await page.waitForTimeout(500);
await page.screenshot({ path: `${SHOTS}session-context-breakdown.png` });
await page.keyboard.press("Escape");
await page.waitForTimeout(400);
await page.screenshot({ path: `${SHOTS}session-stats-chip.png` });

await page.goto(`${BASE}/?app=yash.stats.history`);
await page.locator("[data-stats-chart=tokens] svg").waitFor();
await page.locator("[data-stats-chart=tokens] [data-stats-step=filled]").last().hover();
await page.locator("[data-stats-tooltip]").waitFor();
console.log((await page.locator("[data-stats-tooltip]").innerText()).replace(/\s+/g, " "));
await page.screenshot({ path: `${SHOTS}stats-history.png`, fullPage: true });
await page.getByRole("button", { name: "7 days" }).click();
await page.getByText("Spend per day").waitFor();
await page.waitForTimeout(400);
await page.screenshot({ path: `${SHOTS}stats-history-7d.png` });
console.log(await page.locator("[data-stats-models]").innerText());
assert.deepEqual(errors, []);
console.log("stats: ok");
await browser.close();
const dark = await open({ scheme: "dark" });
await dark.page.goto(`${BASE}/?app=yash.stats.history`);
await dark.page.locator("[data-stats-chart=tokens] svg").waitFor();
await dark.page.waitForTimeout(500);
await dark.page.screenshot({ path: `${SHOTS}stats-history-dark.png` });
assert.deepEqual(dark.errors, []);
await dark.browser.close();
