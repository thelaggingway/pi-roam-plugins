// node e2e/session.mjs <model id> <message> [message...] : a real session through the page, one turn each.
import { BASE, open, pickModel } from "./lib.mjs";
const [model, ...turns] = process.argv.slice(2);
const { browser, page, errors } = await open();
await page.goto(`${BASE}/?app=pi.coding.app`);
await pickModel(page, model);
await page.waitForTimeout(400);
for (const [at, turn] of turns.entries()) {
	await page.locator("[role=textbox][data-message]").last().click();
	await page.keyboard.type(turn);
	await page.keyboard.press("Enter");
	const chip = page.locator("[data-stats-chip]");
	await page.locator("[data-stats-chip=live]").waitFor({ timeout: 30_000 });
	const seen = new Set();
	const until = Date.now() + 240_000;
	let quiet = 0;
	while (Date.now() < until && quiet < 6) {
		const busy = (await page.getByRole("button", { name: /^stop/i }).count()) > 0;
		if ((await chip.getAttribute("data-stats-chip")) === "live") seen.add((await chip.innerText()).replace(/\s+/g, " "));
		quiet = busy ? 0 : quiet + 1;
		await page.waitForTimeout(400);
	}
	console.log(`turn ${at + 1}: live readings ${seen.size}, e.g.`, [...seen].slice(0, 6));
	console.log("  settled:", (await chip.innerText()).replace(/\s+/g, " "));
}
console.log(page.url());
await page.screenshot({ path: "/data/tmp/session.png" });
console.log("errors", errors);
await browser.close();
