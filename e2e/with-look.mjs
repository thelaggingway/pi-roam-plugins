// node e2e/with-look.mjs <check> [check...] : runs browser checks from the default look, then puts the person's own back.
// The checks change layouts and backgrounds, which are the signed-in person's, on every device.
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { BASE, open } from "./lib.mjs";

const read = `import json,os,sqlite3
c=sqlite3.connect("file:"+os.path.expanduser("~/.local/share/pi/pis/default/server/store.sqlite")+"?mode=ro",uri=True)
r=c.execute('select value from "pi.preferences.store:pi.preferences.values" where key=?',("yash.ascend.look",)).fetchone()
print(r[0] if r else "{}")`;
const look = () => JSON.parse(execFileSync("python3", ["-I", "-c", read], { encoding: "utf8" }));
const FIRST = { sidebar: "ridge", home: "ridge", compact: false, scene: "contours", sections: "none", everyView: false };

async function set(want) {
	const { browser, page } = await open({ width: 1500, height: 950 });
	await page.goto(`${BASE}/?app=yash.ascend.app`);
	const shell = page.locator("[data-ascend]");
	await shell.waitFor();
	const layouts = async (act) => {
		await page.locator("[data-ascend-layout-menu]").click();
		await act();
		await page.waitForTimeout(500);
		await page.keyboard.press("Escape");
		await page.waitForTimeout(300);
	};
	// "More views" stands in Ridge alone.
	await layouts(() => page.locator("[data-ascend-design=ridge]").click());
	const more = page.getByRole("button", { name: want.everyView ? /more views/ : "Fewer views" });
	if ((await more.count()) > 0) await more.click();
	await page.locator("[data-ascend-filters]").click();
	await page.locator("[data-ascend-sections]").selectOption(want.sections ?? (want.byProject ? "project" : "none"));
	await page.waitForTimeout(400);
	await layouts(async () => {
		await page.locator(`button[data-ascend-scene=${want.scene ?? "contours"}]`).click();
		await page.waitForTimeout(400);
		await page.getByText(want.compact ? "Compact" : "Comfortable", { exact: true }).click();
		await page.waitForTimeout(400);
		await page.locator("[data-ascend-mix=home]").selectOption(want.home);
		await page.waitForTimeout(400);
		await page.locator("[data-ascend-mix=sidebar]").selectOption(want.sidebar);
	});
	await browser.close();
}

const before = look();
await set(FIRST);
let failed = 0;
try {
	for (const check of process.argv.slice(2)) {
		const ran = spawnSync("node", [fileURLToPath(new URL(`./${check}.mjs`, import.meta.url))], { encoding: "utf8", timeout: 300_000 });
		failed += ran.status === 0 ? 0 : 1;
		console.log(ran.status === 0 ? "ok  " : "FAIL", check, ran.status === 0 ? "" : (ran.stdout + ran.stderr).slice(-1200));
	}
} finally {
	await set(before);
	const now = look();
	const off = Object.keys(FIRST).filter((key) => (now[key] ?? null) !== (before[key] ?? null));
	console.log("look put back:", off.length === 0 ? "as it was" : `differs in ${off}`);
}
process.exitCode = failed === 0 ? 0 : 1;
