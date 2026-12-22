// node e2e/look.mjs <path> <name> [width] : a look at one address.
import { BASE, open } from "./lib.mjs";
const [path = "/", name = "look", width = "1440"] = process.argv.slice(2);
const { browser, page, errors } = await open({ width: Number(width) });
await page.goto(BASE + path);
await page.waitForTimeout(3500);
await page.screenshot({ path: `/data/tmp/${name}.png` });
console.log(page.url(), (await page.locator("body").innerText()).slice(0, 1500));
console.log("errors", errors);
await browser.close();
