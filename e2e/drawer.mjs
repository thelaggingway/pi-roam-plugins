// node e2e/drawer.mjs <session address> <name> [width] [scheme] : the breakdown drawer of a session.
import { BASE, open } from "./lib.mjs";

const [path, name, width = "1440", scheme = "light"] = process.argv.slice(2);
const { browser, page, errors } = await open({ width: Number(width), scheme });
await page.goto(BASE + path);
await page.locator("[data-stats-chip]").click();
await page.waitForTimeout(1200);
await page.screenshot({ path: `/data/tmp/${name}.png` });
console.log(await page.locator("[data-stats-breakdown]").innerText());
await page.goBack();
await page.waitForTimeout(600);
console.log("Back closed it:", (await page.locator("[data-stats-drawer]").count()) === 0);
console.log("errors", errors);
await browser.close();
