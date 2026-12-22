// The Instabox app end to end on its demo account: filter, group, open, pause, files, delete with its confirmation, 
// new Secret, a command, the workspace's parts, and a real device code from the CLI.
import assert from "node:assert/strict";
import { BASE, open, SHOTS } from "./lib.mjs";

const { browser, page, errors } = await open();
const app = `${BASE}/-/machines?app=yash.instabox-ui.app`;
await page.goto(app);
const rows = page.locator("[data-instabox-machine]");
await rows.first().waitFor();
assert.equal(await rows.count(), 8);
await page.screenshot({ path: `${SHOTS}instabox-machines.png` });

await page.getByRole("button", { name: /^Problems/ }).click();
assert.equal(await rows.count(), 4);
await page.getByRole("button", { name: /^All/ }).click();
await page.locator("[data-instabox-group]").selectOption("label:app");
await page.getByPlaceholder(/Filter by/).fill("checkout");
assert.equal(await rows.count(), 3);
await page.screenshot({ path: `${SHOTS}instabox-grouped.png` });
await page.getByPlaceholder(/Filter by/).fill("");

const db = page.locator('[data-instabox-machine="m_demo_staging_db"]');
await db.getByRole("button", { name: "Resume" }).click();
await db.getByText("Running").waitFor();
await db.getByRole("button", { name: "Pause" }).click();
await db.getByText("Paused").waitFor();

await db.getByRole("button", { name: "Delete" }).click();
const confirm = page.locator("[data-instabox-confirm]");
const remove = confirm.getByRole("button", { name: "Delete machine" });
assert.ok(await remove.isDisabled());
await confirm.getByRole("textbox").fill("staging-db");
await page.screenshot({ path: `${SHOTS}instabox-delete.png` });
await remove.click();
await db.waitFor({ state: "detached" });
assert.equal(await rows.count(), 7);

await page.getByRole("button", { name: "checkout-api" }).click();
await page.locator("[data-card=metrics] svg").first().waitFor();
await page.waitForTimeout(600);
await page.screenshot({ path: `${SHOTS}instabox-machine.png`, fullPage: false });
for (const [view, mark] of [
	["processes", "[data-instabox-table=processes]"],
	["secrets", "[data-instabox-table=machine-secrets]"],
	["access", "[data-card=ssh]"],
	["settings", "[data-card=network]"],
]) {
	await page.locator(`[data-tab=${view}]`).last().click();
	await page.locator(mark).waitFor();
	await page.waitForTimeout(300);
	await page.screenshot({ path: `${SHOTS}instabox-machine-${view}.png` });
}
await page.locator("[data-tab=access]").click();
await page.getByLabel("Port", { exact: true }).fill("4321");
await page.getByRole("button", { name: "Publish", exact: true }).click();
const published = page.locator("[data-instabox-ports] tr").filter({ hasText: "4321" });
await published.getByText("public", { exact: true }).waitFor();
assert.equal(await page.locator("[data-instabox-once]").count(), 0, "public: an address, no secret link to keep");
await page.locator("[data-tab=run]").click();
await page.getByLabel("Command").fill("uname -a");
await page.getByRole("button", { name: "Run", exact: true }).click();
await page.locator("[data-instabox-output]").getByText("6.18.60-instabox").waitFor();
await page.screenshot({ path: `${SHOTS}instabox-machine-run.png` });
await page.locator("[data-tab=logs]").click();
await page.getByText("systemd[1]").first().waitFor();
await page.locator("[data-tab=files]").click();
await page.getByText("nothing is read until you ask").waitFor();
await page.getByRole("button", { name: "Read" }).click();
await page.getByRole("button", { name: /README\.md/ }).click();
await page.locator("[data-instabox-file]").getByText("The API behind the cart").waitFor();
await page.goBack();

for (const [tab, mark] of [
	["snapshots", "[data-instabox-snapshots]"],
	["ports", "[data-instabox-ports]"],
	["secrets", "[data-instabox-table=secrets]"],
	["ci", "[data-instabox-table=ci]"],
	["usage", "[data-instabox-usage]"],
]) {
	await page.locator(`[data-tab=${tab}]`).click();
	await page.locator(mark).waitFor();
	await page.screenshot({ path: `${SHOTS}instabox-${tab}.png` });
}
await page.locator("[data-tab=ports]").click();
const inspector = page.locator("[data-instabox-ports] tr").filter({ hasText: "inspector" });
if ((await inspector.getByRole("button", { name: "Make public" }).count()) > 0) {
	await inspector.getByRole("button", { name: "Make public" }).click();
	await inspector.getByText("public", { exact: true }).waitFor();
}
// A Secret: its value leaves the page, its name comes back.
await page.locator("[data-tab=secrets]").click();
await page.getByLabel("Secret name").fill("OPENAI_API_KEY");
await page.getByLabel("Secret value").fill("sk-invented-for-this-check");
await page.locator("[data-card=secret]").getByRole("button", { name: "OpenAI" }).click();
await page.getByRole("button", { name: "Save secret" }).click();
await page.locator("[data-row=OPENAI_API_KEY]").waitFor();
assert.ok(!(await page.content()).includes("sk-invented"));

// Edited: its name stays, its hosts are there, its value is typed again.
await page.locator("[data-row=GITHUB_TOKEN]").getByRole("button", { name: "Edit" }).click();
const edit = page.locator("[data-instabox-edit]");
assert.equal(await edit.getByLabel("Secret name").inputValue(), "GITHUB_TOKEN");
assert.ok(await edit.getByLabel("Secret name").isDisabled());
await edit.getByLabel("Hosts").fill("api.github.com, uploads.github.com");
await edit.getByLabel("Secret value").fill("invented-again");
await page.waitForTimeout(300);
await page.screenshot({ path: `${SHOTS}instabox-secret-edit.png` });
await edit.getByRole("button", { name: "Save changes" }).click();
await page.locator("[data-row=GITHUB_TOKEN]").getByText("uploads.github.com").waitFor();

// Every command of the CLI on this device, one of them run for real.
await page.locator("[data-tab=commands]").click();
await page.locator("[data-instabox-commands]").waitFor({ timeout: 30_000 });
console.log("commands:", await page.locator("[data-instabox-commands]").getAttribute("data-instabox-commands"));
await page.getByPlaceholder("Search commands").fill("version");
await page.locator("[data-command=version]").click();
await page.getByRole("button", { name: "Run", exact: true }).click();
await page.locator("[data-instabox-run]").first().locator("pre", { hasText: /instabox \d/ }).waitFor();
await page.getByPlaceholder("Search commands").fill("");
await page.locator('[data-command="port publish"]').click();
await page.getByLabel("Arguments").fill("dev 3000");
await page.getByLabel("public", { exact: true }).check();
assert.equal(await page.locator("[data-instabox-line]").innerText(), "instabox port publish --public dev 3000");
await page.waitForTimeout(200);
await page.screenshot({ path: `${SHOTS}instabox-commands.png` });
await page.locator("[data-command=ls]").click();
await page.getByRole("button", { name: "Run", exact: true }).click();
await page.locator("[data-instabox-run=failed]").first().waitFor();

for (const [part, mark] of [
	["Team", "[data-instabox-table=members]"],
	["Keys", "[data-instabox-table=keys]"],
	["Webhooks", "[data-instabox-table=webhooks]"],
	["Identities", "[data-instabox-table=identities]"],
	["Sign-in", "[data-card=sign-in]"],
]) {
	if (part === "Team") await page.locator("[data-tab=workspace]").click();
	else await page.locator("[data-instabox-parts]").getByText(part, { exact: true }).click();
	await page.locator(mark).waitFor();
	await page.waitForTimeout(200);
	await page.screenshot({ path: `${SHOTS}instabox-workspace-${part.toLowerCase()}.png` });
}
await page.locator("[data-tab=machines]").click();
await page.getByRole("button", { name: "New machine" }).click();
await page.locator("[data-instabox-new]").waitFor();
await page.waitForTimeout(500);
await page.screenshot({ path: `${SHOTS}instabox-new.png` });
await page.locator("[data-instabox-new]").getByLabel("Name", { exact: true }).fill("from-the-check");
await page.getByRole("button", { name: "Create machine" }).click();
await page.locator("[data-instabox-detail]").getByText("from-the-check").first().waitFor();

// The real CLI against the real service: a code comes, and Cancel puts it away.
await page.getByRole("button", { name: "Sign in to instabox" }).click();
await page.locator("[data-instabox-login=waiting]").waitFor({ timeout: 130_000 });
await page.screenshot({ path: `${SHOTS}instabox-sign-in.png` });
await page.getByRole("button", { name: "Cancel" }).click();
await page.locator("[data-instabox-login=idle]").waitFor();
assert.deepEqual(errors, []);
console.log("instabox: ok");
await browser.close();
