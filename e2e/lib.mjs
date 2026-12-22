// Shared by the browser checks: a signed-in Firefox, every console error and page error collected.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { firefox } from "playwright";

export const BASE = "http://127.0.0.1:8799";
export const SHOTS = fileURLToPath(new URL("../screenshots/", import.meta.url));
const STATE = fileURLToPath(new URL("./auth-state.json", import.meta.url));

/** Opens a signed-in page; `errors` fills with what the page reported. */
export async function open({ width = 1440, height = 900, scheme = "light" } = {}) {
	const browser = await firefox.launch({ headless: true, env: { ...process.env, DISPLAY: "" } });
	const options = { viewport: { width, height }, colorScheme: scheme, deviceScaleFactor: 1 };
	const signedIn = existsSync(STATE);
	const context = await browser.newContext({ ...options, ...(signedIn ? { storageState: STATE } : {}) });
	const page = await context.newPage();
	const errors = [];
	page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
	page.on("console", (message) => {
		if (message.type() === "error" || /yash|never uses it|answered busy/.test(message.text()))
			errors.push(`${message.type()}: ${message.text()}`);
	});
	if (!signedIn) {
		// The owner's link is single use and never printed.
		const said = execFileSync("pi-roam", [], { encoding: "utf8" });
		await page.goto(/https?:\/\/\S+/.exec(said)[0]);
		await page.waitForTimeout(4000);
		await context.storageState({ path: STATE });
	}
	return { browser, context, page, errors };
}

/** Picks a model by its id in Pi's own picker, in the composer on screen. */
export async function pickModel(page, id) {
	await page.locator("button").filter({ hasText: /\(bifrost\)/ }).last().click();
	await page.getByPlaceholder("Search models").fill(id);
	await page.getByRole("option", { name: id }).first().click();
}
