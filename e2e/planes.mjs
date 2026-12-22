// Amp and Capy end to end on their demo data, each its own plugin's app: every view, live streams through the relay, and the route's
// own refusals.
import assert from "node:assert/strict";
import { BASE, open, SHOTS } from "./lib.mjs";

const { browser, page, errors } = await open();
// The demos remember what they were told until Pi restarts: each run says something of its own.
const mark = String(Date.now()).slice(-6);
const at = (plugin) => `${BASE}/?app=yash.${plugin}.app`;
const streams = [];
page.on("response", (response) => {
	if (response.url().includes("/stream/"))
		streams.push([response.status(), response.headers()["content-type"], response.headers()["cache-control"]]);
});

await page.goto(at("capy"));
await page.locator("[data-capy-threads]").getByText("Rate limit the public API").waitFor();
await page.getByRole("button", { name: /Checkout/ }).click();
await page.getByText("Fix the flaky checkout test").waitFor();
await page.screenshot({ path: `${SHOTS}planes-capy-folders.png` });
await page.locator("[data-tab=needs-you]").click();
await page.locator("[data-capy-ask]").nth(1).waitFor();
await page.locator("[data-tab=captain]").click();
await page.getByText(/^live/).waitFor();
await page.getByLabel("Message the captain").fill(`Cut release ${mark}`);
await page.getByRole("button", { name: "Send" }).click();
// Words show before the reply is committed: the stream, not a read.
await page.locator('[data-service-chat=capy] [data-from=agent][data-live]').waitFor();
await page.waitForTimeout(500);
await page.screenshot({ path: `${SHOTS}planes-capy-captain.png` });
await page.getByText("I will flag anything that needs you.").last().waitFor();
await page.locator('[data-service-chat=capy] [data-live]').waitFor({ state: "detached" });
assert.equal(await page.getByText(`Cut release ${mark}`, { exact: true }).count(), 1);
await page.locator("[data-tab=usage]").click();
await page.getByText("Frontier model").waitFor();

await page.goto(at("amp"));
await page.getByText("The query scans every variant row.").waitFor();
await page.getByLabel("Follow up").fill(`Add index ${mark}`);
await page.getByRole("button", { name: "Send" }).click();
await page.getByText(new RegExp(`Looking into “Add index ${mark}`)).waitFor();
await page.screenshot({ path: `${SHOTS}planes-amp.png` });
await page.getByText("run the tests after each.").last().waitFor({ timeout: 20_000 });

await page.locator("[data-tab=connection]").click();
await page.locator("[data-service-key]").waitFor();
await page.screenshot({ path: `${SHOTS}planes-connection.png` });

console.log("streams:", streams);
assert.ok(streams.length >= 2 && streams.every(([status, type]) => status === 200 && type.startsWith("text/event-stream")));
const bare = await fetch(`${BASE}/x/yash.amp/stream/threads`);
assert.equal(bare.status, 401, "no sign-in, no stream");
assert.deepEqual(errors, []);
console.log("amp, capy: ok");
await browser.close();
