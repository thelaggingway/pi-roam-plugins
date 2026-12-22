// Makes Ascend this Pi's start app, as its owner does in Preferences.
import { BASE, open } from "./lib.mjs";
const { browser, page } = await open();
await page.goto(`${BASE}/?app=pi.home.app&modal=pi.chrome.me/preferences`);
await page.locator("[data-start-app]").click();
await page.getByRole("menuitemradio", { name: "Ascend" }).or(page.getByRole("option", { name: "Ascend" })).first().click();
await page.waitForTimeout(1000);
await page.goto(`${BASE}/`);
await page.locator("[data-ascend-home]").waitFor();
console.log("start app: Ascend");
await browser.close();
