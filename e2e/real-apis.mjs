// The relay against the real Capy and Amp with a key that isn't one: it is saved in the vault, the services refuse it
// in their own words, and disconnecting brings the demo back.
import assert from "node:assert/strict";
import { BASE, open, SHOTS } from "./lib.mjs";

const { browser, page, errors } = await open();
for (const [plane, view] of [["capy", "folders"], ["amp", "threads"]]) {
	await page.goto(`${BASE}/-/connection?app=yash.${plane}.app`);
	await page.locator("[data-service-key]").fill("not-a-real-key");
	await page.getByRole("button", { name: "Save" }).click();
	const outcome = page.locator("[data-service-mode=live], [data-error-line]").first();
	await outcome.waitFor({ timeout: 15_000 });
	console.log(plane, "mode:", await page.locator("[data-service]").getAttribute("data-service-mode"), await page.locator("[data-error-line]").allInnerTexts());
	if (plane === "capy") await page.screenshot({ path: `${SHOTS}planes-connected.png` });
	await page.locator(`[data-tab=${view}]`).click();
	const refusal = page.locator("[data-error-line]").filter({ hasText: /\S/ }).first();
	await refusal.waitFor({ timeout: 35_000 });
	console.log(plane, "said:", await refusal.innerText());
	await page.locator("[data-tab=connection]").click();
	await page.getByRole("button", { name: "Disconnect" }).click();
	await page.locator("[data-service-mode=demo]").waitFor();
}
console.log("errors", errors);
await browser.close();
