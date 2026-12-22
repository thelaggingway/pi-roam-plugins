// The sidebar end to end: right click, groups, pins, settling, snoozing, nesting, subagents, filters, the archive, tabs
// with their keys. It leaves everything as it was.
import assert from "node:assert/strict";
import { BASE, open, SHOTS } from "./lib.mjs";

const { browser, context, page, errors } = await open({ width: 1500, height: 950 });
await context.grantPermissions([]).catch(() => {});
const shot = (name) => page.screenshot({ path: `${SHOTS}sidebar-${name}.png` });
const row = (id) => page.locator(`aside [data-ascend-session="${id}"]`);
const menu = page.locator("[data-ascend-menu]");
const act = async (id, ...labels) => {
	await row(id).click({ button: "right" });
	await menu.waitFor();
	for (const label of labels) await menu.getByText(label, { exact: true }).first().click();
	await menu.waitFor({ state: "detached" });
};
await page.goto(`${BASE}/?app=yash.ascend.app`);
await page.locator("aside [data-ascend-session]").nth(3).waitFor();
assert.equal(await page.locator("[data-ascend-tabs]").count(), 0, "no tabs, no bar");
const ids = await page.locator("aside [data-ascend-session]").evaluateAll((rows) => rows.map((one) => one.dataset.ascendSession));
const [one, two, three] = ids;

await row(one).click({ button: "right" });
await menu.waitFor();
await page.waitForTimeout(250);
await shot("menu");
console.log("menu:", (await menu.innerText()).split("\n").filter(Boolean).join(" | "));
await page.keyboard.press("Escape");

// A group: made from the menu, its dot on the row, renamed, filtered by, ungrouped, deleted.
await row(one).click({ button: "right" });
await menu.getByText("Move to group", { exact: true }).click();
const sheet = page.locator("[data-ascend-group]");
if ((await sheet.count()) === 0 && (await menu.count()) > 0) await menu.getByText("New group…").click();
await sheet.waitFor();
await sheet.getByLabel("Group name").fill("Check group");
await sheet.getByLabel("violet").click();
await shot("group");
await sheet.getByRole("button", { name: "Create" }).click();
await row(one).getByText("Check group").waitFor();

await act(two, "Pin");
await page.getByRole("button", { name: /^Pinned/ }).waitFor();
await act(three, "Settle");
await row(three).waitFor({ state: "detached" });

const filters = page.locator("[data-ascend-filters]");
await filters.click();
await page.locator("[data-ascend-filter-panel]").getByRole("button", { name: "Settled" }).click();
await row(three).waitFor();
assert.equal(await filters.getAttribute("data-ascend-filters"), "1");
await act(three, "Unsettle");
await row(three).waitFor({ state: "detached" });
await page.locator("[data-ascend-filter-panel]").getByRole("button", { name: "Open", exact: true }).click();
await act(three, "Snooze", "1 hour");
await row(three).waitFor({ state: "detached" });
await page.locator("[data-ascend-filter-panel]").getByRole("button", { name: "Settled" }).click();
await row(three).getByText(/^till /).waitFor();
await act(three, "Wake now");
await page.locator("[data-ascend-filter-panel]").getByRole("button", { name: "Open", exact: true }).click();
await page.locator("[data-ascend-filter=group]").selectOption({ label: "Check group" });
assert.equal(await page.locator("aside [data-ascend-session]").count(), 1);
await page.waitForTimeout(200);
await shot("filters");
await page.getByRole("button", { name: "Clear filters" }).click();

// Nested under another, folded with it, and out again.
await act(three, "Nest under", (await row(one).innerText()).split("\n").find(Boolean));
const fold = row(one).locator("xpath=..").getByRole("button", { name: /below/ });
await fold.waitFor();
if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
await page.waitForTimeout(200);
await shot("nested");
await fold.click();
await row(three).waitFor({ state: "detached" });
await fold.click();
await act(three, "Unnest");

// Pi's own subagents of a team, below its session; one opens as a conversation.
const team = page.locator("aside [data-ascend-session]").filter({ hasText: /slug\.mjs|TOML or JSON/ }).first();
if ((await team.count()) > 0) {
	const teamFold = team.locator("xpath=..").getByRole("button", { name: /below/ });
	if ((await teamFold.getAttribute("aria-expanded")) === "false") await teamFold.click();
	await page.locator("[data-ascend-helper]").nth(2).waitFor();
	const helper = page.locator("[data-ascend-helper]").first();
	const name = await helper.locator("span").innerText();
	await helper.click();
	await page.locator("[data-session-talk]").waitFor();
	assert.equal(await page.locator("[data-ascend-title]").innerText(), name);
	await page.waitForTimeout(1200);
	await shot("subagents");
	await teamFold.click();
}

// Tabs: hidden until there is one; by menu, by keys.
await act(one, "Open in tab");
await act(two, "Open in tab");
const tabs = page.locator("[data-ascend-tab]");
await tabs.nth(1).waitFor();
await tabs.first().getByRole("button").first().click();
await page.locator(`[data-ascend-tab="${one}"][data-shown]`).waitFor();
await page.keyboard.press("Alt+BracketRight");
await page.locator(`[data-ascend-tab="${two}"][data-shown]`).waitFor();
await page.waitForTimeout(700);
await shot("tabs");
await page.reload();
await tabs.nth(1).waitFor();
await page.keyboard.press("Alt+BracketLeft");
await page.locator(`[data-ascend-tab="${one}"][data-shown]`).waitFor();
await page.keyboard.press("Alt+w");
await page.waitForFunction(() => document.querySelectorAll("[data-ascend-tab]").length === 1);
await page.keyboard.press("Alt+w");
await page.locator("[data-ascend-tabs]").waitFor({ state: "detached" });

// Marked unread, read by opening it.
await page.keyboard.press("Alt+h");
await act(three, "Mark unread");
await page.locator(`aside [data-ascend-session="${three}"][data-state=ready]`).waitFor();
await row(three).click();
await page.locator(`aside [data-ascend-session="${three}"][data-state=quiet]`).waitFor();

// Renamed, then into the archive and back.
await act(three, "Rename…");
const name = page.getByLabel("The session's name");
const was = await name.inputValue();
await name.fill("Renamed by the check");
await page.getByRole("button", { name: "Rename", exact: true }).click();
await row(three).getByText("Renamed by the check").waitFor();
await act(three, "Archive");
await row(three).waitFor({ state: "detached" });
if ((await page.locator("[data-ascend-filter-panel]").count()) === 0) await filters.click();
await page.locator("[data-ascend-filter-panel]").getByRole("button", { name: "Archived" }).click();
const archived = page.locator("[data-ascend-archived] > div").filter({ hasText: "Renamed by the check" });
await archived.waitFor();
await shot("archived");
await archived.getByRole("button", { name: "Restore" }).click();
await page.locator("[data-ascend-filter-panel]").getByRole("button", { name: "Open", exact: true }).click();
await row(three).waitFor();
await act(three, "Rename…");
await name.fill(was);
await page.getByRole("button", { name: "Rename", exact: true }).click();

// The rest of the menu opens what it says; nothing is deleted.
await act(three, "Machine and folder…");
await page.getByText("works in:").waitFor();
await page.waitForTimeout(300);
await shot("machine");
await page.keyboard.press("Escape");
await act(three, "Delete…");
await page.locator("[data-ascend-delete]").getByRole("button", { name: "Cancel" }).click();
await row(three).waitFor();
await act(three, "New nested session");
await page.getByText("It will be nested under").waitFor();

await act(two, "Unpin");
await act(one, "Ungroup");
await page.locator("[data-ascend-filter=group]").selectOption({ label: "Check group" });
await page.getByLabel("Edit this group").click();
await sheet.getByRole("button", { name: "Delete group" }).click();
await page.locator("[data-ascend-filter=group]").waitFor({ state: "detached" });
await filters.click();
assert.deepEqual(errors, []);
console.log("sidebar: ok");
await browser.close();
