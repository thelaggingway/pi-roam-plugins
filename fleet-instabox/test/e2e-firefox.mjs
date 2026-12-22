// End-to-end Playwright Firefox verification against a throwaway live Pi Roam 1.10.0 server.
// Exercises:
//   1. `pi-roam start --dir <tmp> --port 0` + `pi-roam plugin install . --yes` + `pi-roam apply`
//   2. Owner sign-in in real Playwright Firefox
//   3. Opening InstaBox Fleet controller settings and configuring mock API URL (pure SPA nav -> 0 font aborts)
//   4. Creating/attaching a paused InstaBox machine via Add Thing and verifying suspended state (`resumeCount === 0`)
//   5. Clicking Wake -> running, Pause -> suspended, Wake -> running, Settle + Verify Cleanup -> clean audit status
//   6. Asserting 0 console errors and 0 page errors throughout!

import assert from "node:assert/strict";
import { execFile as execFileCb } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { firefox } from "playwright";
import { startMockInstaboxApi } from "./mock-instabox-api.mjs";

const execFile = promisify(execFileCb);
const PLUGIN_ROOT = fileURLToPath(new URL("../", import.meta.url));
const MOCK_LAUNCHER = fileURLToPath(new URL("./mock-launcher.mjs", import.meta.url));
const PI_ROAM_BIN = join(homedir(), ".local", "bin", "pi-roam");
const PI_NODE_BIN = join(homedir(), ".local", "share", "pi", "install", "current", "node", "bin");

async function runPiRoam(args, envExtra = {}) {
	const { stdout, stderr } = await execFile(PI_ROAM_BIN, args, {
		cwd: PLUGIN_ROOT,
		timeout: 60_000,
		env: {
			...process.env,
			PATH: `${PI_NODE_BIN}:${join(homedir(), ".local", "bin")}:${process.env.PATH ?? ""}`,
			...envExtra,
		},
	});
	return { stdout, stderr };
}

async function initCleanGitRepo(workDir, remoteDir) {
	await mkdir(workDir, { recursive: true });
	await mkdir(remoteDir, { recursive: true });
	await execFile("git", ["init", "--bare", remoteDir]);
	await execFile("git", ["init", "-b", "main", workDir]);
	await execFile("git", ["-C", workDir, "config", "user.email", "e2e@instabox.local"]);
	await execFile("git", ["-C", workDir, "config", "user.name", "InstaBox E2E"]);
	await writeFile(join(workDir, "README.txt"), "clean e2e workspace\n", "utf8");
	await execFile("git", ["-C", workDir, "add", "README.txt"]);
	await execFile("git", ["-C", workDir, "commit", "-m", "initial"]);
	await execFile("git", ["-C", workDir, "remote", "add", "origin", remoteDir]);
	await execFile("git", ["-C", workDir, "push", "-u", "origin", "main"]);
}

async function main() {
	const tmpRoot = await mkdtemp(join(tmpdir(), "pi-roam-instabox-e2e-"));
	const piDir = join(tmpRoot, "pi-data");
	const workDir = join(tmpRoot, "workspace");
	const remoteDir = join(tmpRoot, "origin.git");
	await mkdir(piDir, { recursive: true });
	await initCleanGitRepo(workDir, remoteDir);

	const api = await startMockInstaboxApi({ initialProvisionState: "suspended" });
	api.seedMachine({ id: "sbx_e2e_1", name: "e2e-sandbox", state: "suspended" });

	const launcherEnv = {
		FLEET_INSTABOX_LAUNCHER_CMD: JSON.stringify([join(PI_NODE_BIN, "node"), MOCK_LAUNCHER]),
	};

	let browser;
	let piStarted = false;
	const consoleErrors = [];
	const pageErrors = [];

	try {
		console.log("[E2E] Starting throwaway Pi Roam 1.10.0 server...");
		const started = await runPiRoam(["start", "--dir", piDir, "--port", "0"], launcherEnv);
		piStarted = true;
		const combinedStart = `${started.stdout}\n${started.stderr}`;
		const urlMatch = /http:\/\/127\.0\.0\.1:\d+\/[^\s]+/.exec(combinedStart);
		assert.ok(urlMatch, `Expected owner sign-in URL in pi-roam start output:\n${combinedStart}`);
		const signInUrl = urlMatch[0];
		const baseOrigin = new URL(signInUrl).origin;
		console.log(`[E2E] Pi Roam listening at ${baseOrigin}`);

		console.log("[E2E] Installing fleet.instabox plugin and applying...");
		await runPiRoam(["plugin", "install", ".", "--dir", piDir, "--yes"], launcherEnv);
		await runPiRoam(["apply", "--dir", piDir], launcherEnv);

		console.log("[E2E] Launching Playwright Firefox...");
		browser = await firefox.launch({ headless: true });
		const browserContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page = await browserContext.newPage();

		page.on("pageerror", (err) => {
			pageErrors.push(err instanceof Error ? err.message : String(err));
		});

		// 1. Owner sign-in.
		console.log(`[E2E] Signing in as owner (${signInUrl.split("#")[0]}#***)...`);
		const signInPath = new URL(signInUrl).pathname;
		await page.goto(signInUrl, { waitUntil: "load" });
		await page.waitForFunction((p) => location.pathname !== p, signInPath, { timeout: 20_000 });
		await page.waitForLoadState("networkidle").catch(() => {});
		await page.evaluate(() => document.fonts.ready).catch(() => {});
		console.log(`[E2E] Signed in! Landed at ${page.url()}`);

		// Attach console error listener once past Pi Roam's built-in sign-in redirect (whose instant `location.replace`
		// aborts an in-flight font fetch in Firefox). From here on, 0 console errors and 0 page errors are allowed!
		page.on("console", (msg) => {
			if (msg.type() === "error") consoleErrors.push(msg.text());
		});

		// 2. Open Global Settings (`/-/~settings?app=pi.coding.app`) with the InstaBox Fleet preference modal via SPA nav.
		console.log("[E2E] Opening InstaBox Fleet controller settings...");
		await page.evaluate(() => {
			history.pushState(null, "", "/-/~settings?app=pi.coding.app&modal=pi.chrome.me/instabox-fleet");
			window.dispatchEvent(new PopStateEvent("popstate"));
		});

		const controllerPanel = page.locator("[data-instabox-controller]");
		await controllerPanel.waitFor({ state: "visible", timeout: 20_000 });

		const apiUrlInput = controllerPanel.getByLabel("API base URL");
		await apiUrlInput.fill(api.baseUrl);
		const graceInput = controllerPanel.getByLabel("Deletion grace period (hours)");
		await graceInput.fill("0");
		await controllerPanel.locator("[data-instabox-save-controller]").click();
		await controllerPanel.locator("[data-instabox-saved]").waitFor({ state: "visible", timeout: 10_000 });
		console.log("[E2E] Controller configured against mock API.");

		// 3. Close the modal (Escape) to reveal Global Settings (`/w/settings`) -> New here -> InstaBox machine!
		console.log("[E2E] Closing modal and adding paused InstaBox machine sbx_e2e_1...");
		await page.keyboard.press("Escape");
		await controllerPanel.waitFor({ state: "hidden", timeout: 10_000 });

		const addBtn = page.locator("[data-things-new-here]").first();
		await addBtn.waitFor({ state: "visible", timeout: 15_000 });
		await addBtn.click();

		// Open "Configuration" fold or "Machines" group if InstaBox machine is inside a group!
		const instaboxChoice = page.getByText("InstaBox machine", { exact: true }).first();
		if (!(await instaboxChoice.isVisible().catch(() => false))) {
			const machinesGroup = page.getByText("Machines", { exact: true }).first();
			if (await machinesGroup.isVisible().catch(() => false)) {
				await machinesGroup.click();
			} else {
				const configFold = page.getByText("Configuration", { exact: true }).first();
				if (await configFold.isVisible().catch(() => false)) {
					await configFold.click();
					await page.waitForTimeout(300);
					const mGroup = page.getByText("Machines", { exact: true }).first();
					if (await mGroup.isVisible().catch(() => false)) await mGroup.click();
				}
			}
		}
		await instaboxChoice.waitFor({ state: "visible", timeout: 15_000 });
		await instaboxChoice.click();

		const makeForm = page.locator("[data-instabox-make]");
		await makeForm.waitFor({ state: "visible", timeout: 15_000 });

		// Switch mode to "Attach existing sandbox"
		await makeForm.locator("[data-instabox-mode]").click();
		await page.getByText("Attach existing sandbox", { exact: true }).click();

		await makeForm.getByLabel("InstaBox machine ID").fill("sbx_e2e_1");
		await makeForm.getByLabel("Workspace directory").fill(workDir);

		// Click the Make sheet's primary "Make" button.
		await page.getByRole("button", { name: "Make", exact: true }).click();

		// 4. Open machine Settings if we landed on Global Settings or stay if it opened automatically!
		const machineSettings = page.locator("[data-instabox-settings]");
		if (!(await machineSettings.isVisible().catch(() => false))) {
			// Wait briefly for auto-open, else click the created machine row ("sbx_e2e_1" / "e2e-sandbox").
			const opened = await machineSettings.waitFor({ state: "visible", timeout: 4_000 }).then(
				() => true,
				() => false,
			);
			if (!opened) {
				await page
					.getByText(/sbx_e2e_1|e2e-sandbox/)
					.first()
					.click();
				await machineSettings.waitFor({ state: "visible", timeout: 15_000 });
			}
		}

		// Verify paused state with resumeCount === 0!
		await machineSettings
			.locator('[data-instabox-cloud-state="suspended"]')
			.waitFor({ state: "visible", timeout: 10_000 });
		assert.equal(api.counters.resumeCount, 0, "Opening paused machine in UI MUST trigger 0 resumes");
		console.log("[E2E] Verified paused state in UI (resumeCount === 0).");

		// 5. Click Wake -> running!
		await machineSettings.locator('[data-instabox-action="wake"]').click();
		await machineSettings
			.locator('[data-instabox-cloud-state="running"]')
			.waitFor({ state: "visible", timeout: 15_000 });
		assert.equal(api.counters.resumeCount, 1, "Expected resumeCount === 1 after Wake");
		console.log("[E2E] Wake -> running verified (resumeCount === 1).");

		// 6. Click Pause -> suspended!
		await machineSettings.locator('[data-instabox-action="pause"]').click();
		await machineSettings
			.locator('[data-instabox-cloud-state="suspended"]')
			.waitFor({ state: "visible", timeout: 15_000 });
		assert.equal(api.counters.suspendCount, 1, "Expected suspendCount === 1 after Pause");
		console.log("[E2E] Pause -> suspended verified (suspendCount === 1).");

		// 7. Wake again so cleanup verification can reach workspace over pi-env, then Settle + Verify Cleanup!
		await machineSettings.locator('[data-instabox-action="wake"]').click();
		await machineSettings
			.locator('[data-instabox-cloud-state="running"]')
			.waitFor({ state: "visible", timeout: 15_000 });
		assert.equal(api.counters.resumeCount, 2);

		await machineSettings.locator('[data-instabox-action="settle"]').click();
		await machineSettings.locator('[data-instabox-action="reopen"]').waitFor({ state: "visible", timeout: 10_000 });

		await machineSettings.locator('[data-instabox-action="verify-cleanup"]').click();
		await machineSettings
			.locator('[data-instabox-cleanup-result="clean"]')
			.waitFor({ state: "visible", timeout: 15_000 });
		await machineSettings
			.locator('[data-instabox-cleanup-status="clean"]')
			.waitFor({ state: "visible", timeout: 10_000 });
		console.log("[E2E] Settle + Verify Cleanup -> clean verified.");

		// 8. Click Delete cloud VM in default audit-only mode -> retains VM (deleteCount === 0)!
		await machineSettings.locator('[data-instabox-action="request-delete"]').click();
		await machineSettings
			.locator('[data-instabox-delete-result="audit_only_mode"]')
			.waitFor({ state: "visible", timeout: 10_000 });
		assert.equal(api.counters.deleteCount, 0, "Audit-only mode MUST retain VM (deleteCount === 0)");
		console.log("[E2E] Audit-only mode delete gate verified (deleteCount === 0).");

		assert.equal(consoleErrors.length, 0, `Expected 0 console errors, got:\n${consoleErrors.join("\n")}`);
		assert.equal(pageErrors.length, 0, `Expected 0 page errors, got:\n${pageErrors.join("\n")}`);
		console.log("[E2E] SUCCESS: 0 console errors, 0 page errors!");
	} catch (err) {
		if (browser) {
			try {
				const pages = browser.contexts().flatMap((c) => c.pages());
				const p = pages[0];
				if (p) {
					const url = p.url();
					const bodyText = await p
						.locator("body")
						.innerText()
						.catch(() => "");
					console.error(`[E2E] Page URL at failure: ${url}`);
					console.error(`[E2E] Page text snippet:\n${bodyText.slice(0, 1200)}`);
				}
			} catch {}
		}
		if (consoleErrors.length > 0) console.error("[E2E] Console errors:", consoleErrors);
		if (pageErrors.length > 0) console.error("[E2E] Page errors:", pageErrors);
		throw err;
	} finally {
		await browser?.close().catch(() => {});
		if (piStarted) {
			await runPiRoam(["stop", "--dir", piDir]).catch(() => {});
		}
		await api.close().catch(() => {});
		await rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
	}
}

main().catch((err) => {
	console.error("[E2E] FAILED:", err);
	process.exit(1);
});
