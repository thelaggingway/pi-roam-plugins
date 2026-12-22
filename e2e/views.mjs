// Ascend's own views: the feed deals and moves on, the canvas zooms, places and peeks, the scenes switch, a team is
// asked for. Pass "team" to also start a real council, which costs a few model calls.
import assert from "node:assert/strict";
import { BASE, open, SHOTS } from "./lib.mjs";

const { browser, page, errors } = await open({ width: 1600, height: 950 });
const shot = (name) => page.screenshot({ path: `${SHOTS}ascend-${name}.png` });
await page.goto(`${BASE}/?app=yash.ascend.app`);
await page.locator("[data-ascend-home]").waitFor();

for (const scene of ["aurora", "paper", "coast", "dusk", "mountains", "none", "contours"]) {
	await page.locator("[data-ascend-layout-menu]").click();
	await page.locator(`button[data-ascend-scene=${scene}]`).click();
	await page.locator(`html[data-yash-scene=${scene}]`).waitFor();
	if (scene === "aurora") {
		await page.waitForTimeout(400);
		await shot("layout-menu");
	}
	await page.keyboard.press("Escape");
	await page.locator("[data-ascend-layout-menu][data-popup-open]").waitFor({ state: "detached" });
	await page.waitForTimeout(500);
	await shot(`scene-${scene}`);
}

await page.keyboard.press("Alt+f");
await page.locator("[data-ascend-feed]").getByRole("button", { name: "All", exact: true }).click();
const card = page.locator("[data-ascend-feed-card]");
await card.waitFor();
const first = await card.getAttribute("data-ascend-feed-card");
await page.locator("[data-session-talk]").waitFor();
await page.waitForTimeout(1500);
await shot("feed");
await page.getByRole("button", { name: "The next one" }).click();
await page.waitForFunction((id) => document.querySelector("[data-ascend-feed-card]")?.dataset.ascendFeedCard !== id, first);
await page.keyboard.press("Alt+ArrowLeft");
await page.waitForFunction((id) => document.querySelector("[data-ascend-feed-card]")?.dataset.ascendFeedCard === id, first);

await page.keyboard.press("Alt+c");
await page.locator("[data-ascend-card]").first().waitFor();
await page.waitForTimeout(600);
await shot("canvas");
const zoom = page.locator("[data-canvas-fit]");
const before = await zoom.innerText();
await page.getByRole("button", { name: "Zoom out" }).click();
assert.notEqual(await zoom.innerText(), before);
await zoom.click();
const island = page.locator("[data-island]").first();
const at = await island.boundingBox();
await page.mouse.move(at.x + 40, at.y + 20);
await page.mouse.down();
await page.mouse.move(at.x + 160, at.y + 90, { steps: 5 });
await page.mouse.up();
await page.getByRole("button", { name: "Tidy up" }).waitFor();
const moved = await island.boundingBox();
assert.ok(Math.abs(moved.x - at.x - 120) < 3 && Math.abs(moved.y - at.y - 70) < 3, "the island went with the pointer");
await page.getByRole("button", { name: "Tidy up" }).click();
await page.locator("[data-ascend-card] > button").first().click();
await page.locator("[data-ascend-peek] [data-session-talk]").waitFor();
await page.waitForTimeout(1500);
await shot("canvas-peek");
await page.locator("[data-ascend-peek]").getByRole("button", { name: "Open", exact: true }).click();
await page.locator("[data-ascend=session]").waitFor();

await page.keyboard.press("Alt+t");
await page.locator("[data-ascend-new-team]").waitFor();
await page.waitForTimeout(800);
await shot("teams-council");
await page.locator("[data-ascend-new-team]").getByText("Swarm", { exact: true }).click();
await shot("teams-swarm");
if (process.argv.includes("team")) {
	await page.locator("[data-ascend-new-team]").getByText("Council", { exact: true }).click();
	await page
		.getByLabel("The question")
		.fill("Should a small internal CLI store its settings in TOML or JSON? Decide for a team of three.");
	await page.getByRole("button", { name: "Ask the council" }).click();
	await page.locator("[data-ascend-team=council]").waitFor({ timeout: 60_000 });
	await page.locator("[data-ascend-member]").nth(2).waitFor({ timeout: 120_000 });
	await page.waitForTimeout(6000);
	await shot("council-working");
	const lead = page.getByLabel("The lead");
	const idle = () => page.locator("footer").getByText("0 working").waitFor({ timeout: 300_000 });
	await idle();
	// The prompt names the parts too: the answer alone has them as bold text of its own.
	await lead.locator("strong").filter({ hasText: /^Verdict/ }).last().waitFor({ timeout: 10_000 });
	await page.waitForTimeout(1500);
	await shot("council");

	await page.keyboard.press("Alt+t");
	await page.locator("[data-ascend-new-team]").getByText("Swarm", { exact: true }).click();
	await page
		.getByLabel("The job")
		.fill(
			"In your folder, write slug.mjs exporting slugify(text), slug.test.mjs testing it with node:test, and README.md saying how to use it. Three parts, one worker each.",
		);
	await page.getByLabel("Show me the plan first").uncheck();
	await page.getByRole("button", { name: "Start the swarm" }).click();
	await page.locator("[data-ascend-team=swarm]").waitFor({ timeout: 60_000 });
	await page.locator("[data-ascend-member]").nth(1).waitFor({ timeout: 180_000 });
	await page.waitForTimeout(3000);
	await shot("swarm-working");
	await page.locator("footer").getByText("0 working").waitFor({ timeout: 400_000 });
	await page.waitForTimeout(1500);
	await shot("swarm");
	await page.keyboard.press("Alt+c");
	await page.locator("[data-ascend-card] li").first().waitFor();
	await page.waitForTimeout(800);
	await shot("canvas-team");
}
assert.deepEqual(errors, []);
console.log("ascend views: ok");
await browser.close();
