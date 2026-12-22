// The Settings grid of the Views menu: every entry opens a real page or section, and the two of our own work there.
import assert from "node:assert/strict";
import { BASE, open, SHOTS } from "./lib.mjs";

const { browser, page, errors } = await open({ width: 1500, height: 950 });
const home = `${BASE}/?app=yash.ascend.app`;
const grid = page.locator("[data-ascend-settings]");
const dialog = page.getByRole("dialog");
const start = async () => {
	await page.goto(home);
	await page.locator("[data-ascend]").waitFor();
	await page.locator("header [data-ascend-views]").click();
	await grid.locator("[data-ascend-entry=address]").waitFor();
	await grid.locator("[data-ascend-entry=presets]").waitFor();
};
await start();
await page.waitForTimeout(500);
await page.screenshot({ path: `${SHOTS}ascend-settings-grid.png` });
const ids = await grid.locator("[data-ascend-entry]").evaluateAll((all) => all.map((one) => one.dataset.ascendEntry));
console.log(ids.length, "entries:", ids.join(" "));
/** What each has to show. */
const SHOWS = {
	appearance: [dialog, "Mix and match"],
	preferences: [dialog, "Detail level"],
	keys: [dialog, "Keyboard shortcuts"],
	presets: [dialog, "A preset is a model"],
	profile: [dialog, "Role"],
	"another-device": [dialog, "Open this link on the other device"],
	"sign-ins": [dialog, "This browser"],
	providers: [page.locator("[data-ascend=settings]"), "bifrost"],
	environments: [page.locator("[data-ascend=settings]"), "This device"],
	secrets: [page.locator("[data-ascend=settings]"), "Vault"],
	mcp: [page.locator("[data-ascend=settings]"), "mcp.json"],
	address: [page.locator("[data-ascend=settings]"), "instabox.tech"],
	plugins: [page.locator("body"), "yash.ascend"],
	settings: [page.locator("[data-ascend=settings]"), "Session defaults"],
	coding: [page.locator("[data-coding-start-composer]"), ""],
};
for (const id of ids) {
	await start();
	await grid.locator(`[data-ascend-entry=${id}]`).click();
	const [where, words] = SHOWS[id];
	if (words === "") await where.waitFor();
	else if (id === "plugins") await page.getByText(/Ascend/).first().waitFor();
	else await where.getByText(words).first().waitFor();
	assert.equal(await page.getByText("Not available", { exact: true }).count(), 0, id);
	if (["appearance", "presets", "address"].includes(id)) {
		await page.waitForTimeout(900);
		await page.screenshot({ path: `${SHOTS}settings-${id}.png` });
	}
	console.log("ok", id, new URL(page.url()).pathname + new URL(page.url()).search.replace(/app=[^&]*&?/, ""));
}

// A row pressed inside Pi's settings opens that thing here, and the way back leads to all.
await page.goto(`${BASE}/-/settings/all?app=yash.ascend.app`);
await page.locator("[data-ascend=settings]").getByText("Public address", { exact: true }).first().click();
await page.locator("[data-ascend=settings]").getByText("instabox.tech").first().waitFor();
await page.getByRole("button", { name: "All of Pi's settings" }).click();
await page.locator("[data-ascend=settings]").getByText("Session defaults").first().waitFor();

// Presets: one added, renamed, moved and removed; then one taken in a session.
await page.goto(`${home}&modal=pi.chrome.me/presets`);
const rows = page.locator("[data-composer-preset]");
await rows.first().waitFor();
const before = await rows.count();
await page.getByRole("button", { name: "Add preset" }).click();
await page.locator("[data-composer-preset=new]").waitFor();
await page.getByLabel("Name of @new").fill("Check Me");
await page.keyboard.press("Enter");
await page.locator("[data-composer-preset=check-me]").waitFor();
await page.getByLabel("Move @check-me up").click();
await page.waitForFunction((at) => [...document.querySelectorAll("[data-composer-preset]")][at]?.dataset.composerPreset === "check-me", before - 1);
await page.getByLabel("Remove @check-me").click();
await page.locator("[data-composer-preset=check-me]").waitFor({ state: "detached" });
assert.equal(await rows.count(), before);
await page.goto(home);
await page.locator("[data-ascend]").waitFor();
await page.locator("[data-ascend-session]").filter({ hasText: "Reply with exactly" }).first().click();
const button = page.locator("[data-composer-presets]");
await button.waitFor();
const take = async (alias) => {
	await button.click();
	await page.locator("[data-composer-menu]").getByText(`@${alias}`, { exact: true }).click();
};
await take("qwen");
await page.getByRole("button", { name: /qwen4-35b/ }).or(page.locator("button", { hasText: "qwen4-35b" })).first().waitFor();
await button.click();
await page.waitForTimeout(400);
await page.screenshot({ path: `${SHOTS}session-presets.png` });
await page.keyboard.press("Escape");
await take("flash");
await page.locator("button", { hasText: "deepseek-v4.1-flash" }).first().waitFor();
assert.deepEqual(errors, []);
console.log("settings: ok");
await browser.close();
