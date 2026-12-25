#!/usr/bin/env node
// Live Playwright Firefox E2E walkthrough against a real throwaway Pi Roam 1.10.0 server:
// - Starts `pi-roam --dir <tmp> --port 0 start`
// - Installs `/data/workspace/pi-roam-acp` via `pi-roam plugin install ... --yes` and runs `pi-roam apply`
// - Opens the single-use owner link in headless Playwright Firefox, then navigates to Coding (`/?app=pi.coding.app`)
// - Creates an Antigravity AcpProviderKind (using mock-acp-agent.mjs), verifies TOS notice & Refresh Models
// - Creates an AcpSessionKind from `+ New`, verifies it appears in the Coding rail
// - Sends a prompt that streams thinking + tool/diff card + live permission approval bar
// - Approves permission live in Firefox, verifies assistant reply, thinking, tool diff, and usage footer
// - Switches model & thought_level via pickers and verifies the next turn uses them
// - Asserts zero console errors and zero page errors

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { firefox } from "playwright";

const PLUGIN_ROOT = fileURLToPath(new URL("../", import.meta.url));
const MOCK_AGY = path.join(PLUGIN_ROOT, "test", "mock-acp-agent.mjs");
const PI_ROAM_BIN = path.join(process.env.HOME || "/data/home", ".local", "bin", "pi-roam");

const tmpDir = mkdtempSync(path.join(tmpdir(), "pi-roam-acp-e2e-"));
const workDir = path.join(tmpDir, "work");
mkdirSync(workDir, { recursive: true });

function runPiRoam(args) {
	return execFileSync(PI_ROAM_BIN, ["--dir", tmpDir, ...args], {
		encoding: "utf8",
		env: { ...process.env, INSTABOX_HEADLESS: "1" },
		timeout: 60_000,
	});
}

let browser;
let page;
const consoleErrors = [];
const pageErrors = [];
try {
	console.log("[e2e] Starting throwaway Pi Roam 1.10.0 server in", tmpDir);
	const startOut = runPiRoam(["--port", "0", "start"]);
	console.log(`[e2e] start output:\n${startOut.trim()}`);

	const linkMatch = startOut.match(/http:\/\/127\.0\.0\.1:\d+\/[^\s]+/);
	assert.ok(linkMatch, `Expected single-use owner link in pi-roam start output, got:\n${startOut}`);
	const ownerLink = linkMatch[0];
	const origin = new URL(ownerLink).origin;

	console.log("[e2e] Installing acp plugin into live Pi Roam 1.10.0...");
	const installOut = runPiRoam(["plugin", "install", PLUGIN_ROOT, "--yes"]);
	console.log(`[e2e] plugin install output:\n${installOut.trim()}`);

	console.log("[e2e] Running top-level `pi-roam apply`...");
	const applyOut = runPiRoam(["apply"]);
	console.log(`[e2e] apply output:\n${applyOut.trim()}`);

	console.log("[e2e] Launching Playwright Firefox (headless)...");
	browser = await firefox.launch({ headless: true });
	const browserCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	page = await browserCtx.newPage();

	console.log("[e2e] Signing in with single-use owner link...");
	await page.goto(ownerLink, { waitUntil: "domcontentloaded" });
	await page.waitForURL((u) => !u.pathname.includes("sign-in"), { timeout: 20_000 });

	page.on("console", (msg) => {
		if (msg.type() === "error") consoleErrors.push(msg.text());
	});
	page.on("pageerror", (err) => {
		pageErrors.push(err.message);
	});

	console.log("[e2e] Opening Coding app...");
	await page.goto(`${origin}/?app=pi.coding.app`, { waitUntil: "networkidle" });
	await page.waitForSelector('button:has-text("New")', { timeout: 20_000 });
	console.log("[e2e] Coding app loaded, URL:", page.url());

	// 1. Open "+ New -> ..." menu and create an ACP Provider (Antigravity with mock-acp-agent.mjs).
	console.log("[e2e] Creating ACP Provider via + New menu...");
	await page.locator("[data-coding-new]").first().hover();
	await page.locator("[data-coding-new-more]").first().click({ force: true });
	await page.locator('[data-coding-new-entry="acp.provider"]').click();

	await page.waitForSelector("[data-acp-provider-harness]", { timeout: 15_000 });
	await page.waitForSelector("[data-acp-tos-notice]", { timeout: 10_000 });
	await page.locator("[data-acp-provider-binary]").fill(MOCK_AGY);

	await page
		.getByRole("button", { name: /^(Make|Create|Add)$/i })
		.last()
		.click();

	// Wait for AcpProviderScreen to open.
	await page.waitForSelector("[data-acp-provider-screen]", { timeout: 20_000 });
	assert.ok(
		(await page.locator("[data-acp-tos-notice]").count()) > 0,
		"Expected Antigravity TOS notice on provider page",
	);

	// 2. Click Refresh Models and verify detected version + cached models.
	console.log("[e2e] Refreshing models on provider...");
	await page.locator("[data-acp-refresh-models]").click();
	await page.waitForSelector('[data-acp-model-chip="gemini-3-pro"]', { timeout: 15_000 });
	await page.waitForSelector('[data-acp-model-chip="claude-sonnet-4-5"]', { timeout: 10_000 });
	const verText = await page.locator("[data-acp-detected-version]").textContent();
	assert.match(verText || "", /1\.6\.1-mock/);
	console.log("[e2e] Provider models refreshed, version:", verText);

	// 3. Create an ACP Session via "+ New -> ..." menu in the Coding rail.
	console.log("[e2e] Creating ACP Session via + New menu...");
	await page.locator("[data-coding-new]").first().hover();
	await page.locator("[data-coding-new-more]").first().click({ force: true });
	await page.locator('[data-coding-new-entry="acp.session"]').click();

	await page.waitForSelector("[data-acp-session-folder]", { timeout: 15_000 });
	await page.locator("[data-acp-session-folder]").fill(workDir);
	await page
		.getByRole("button", { name: /^(Make|Create|Add)$/i })
		.last()
		.click();

	await page.waitForSelector("[data-acp-session-screen]", { timeout: 20_000 });

	// Verify ACP Session appears in the Coding rail!
	await page.waitForSelector("[data-acp-rail-section] [data-acp-rail-row]", { timeout: 15_000 });
	console.log("[e2e] ACP Session visible in Coding rail!");

	// 4. Send a prompt that triggers thinking + tool/diff card + live permission approval!
	console.log("[e2e] Sending prompt triggering thinking, tool diff, and live permission approval...");
	await page.locator("[data-acp-prompt-input]").fill("STREAM_FULL hello playwright");
	await page.locator("[data-acp-send]").click();

	// Live permission bar must appear (never auto-approved!).
	await page.waitForSelector("[data-acp-permission-bar]", { timeout: 15_000 });
	console.log("[e2e] Live permission bar rendered! Approving...");
	await page.locator('[data-acp-permission-option="allow_once"]').click();

	// Wait for assistant reply, thinking block, tool diff card, and usage footer!
	await page.waitForSelector('[data-acp-assistant-text]:has-text("PERM=selected:allow_once")', { timeout: 15_000 });
	assert.ok((await page.locator("[data-acp-thought]").count()) > 0, "Expected collapsible thinking block");
	assert.ok(
		(await page.locator('[data-acp-tool-diff="hello.ts"]').count()) > 0,
		"Expected tool diff card for hello.ts",
	);
	await page.locator("[data-acp-session-trigger]").click();
	const usageText = await page.locator("[data-acp-usage-footer]").textContent();
	assert.match(usageText || "", /1,200/);
	assert.match(usageText || "", /64\.5 tok\/s/);
	console.log("[e2e] Streaming text, thinking, tool diff, permission approval, and usage footer verified!");

	// 5. Switch model & thought_level via pickers and send a second prompt!
	console.log("[e2e] Switching model to claude-sonnet-4-5 and thought_level to high...");
	await page.locator("[data-acp-model-picker]").selectOption("claude-sonnet-4-5");
	await page.waitForTimeout(300);
	await page.locator("[data-acp-thought-picker]").selectOption("high");
	await page.waitForTimeout(300);

	await page.keyboard.press("Escape");
	await page.locator("[data-acp-prompt-input]").fill("verify switched model");
	await page.locator("[data-acp-send]").click();
	await page.waitForSelector('[data-acp-assistant-text]:has-text("model=claude-sonnet-4-5 thought=high")', {
		timeout: 15_000,
	});
	console.log("[e2e] Model & thought_level switch verified!");

	// 6. Assert zero console/page errors!
	assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join("; ")}`);
	assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
	console.log(`[e2e] ALL PLAYWRIGHT FIREFOX E2E CHECKS PASSED on ${origin}! (0 console errors, 0 page errors)`);
} catch (err) {
	console.error("[e2e] FAILURE:", err);
	console.error("[e2e] CONSOLE ERRORS:", consoleErrors);
	console.error("[e2e] PAGE ERRORS:", pageErrors);
	if (page) {
		try {
			console.error("[e2e] URL:", page.url());
			console.error("[e2e] BODY:", (await page.locator("body").innerText()).slice(0, 1200));
		} catch {}
	}
	throw err;
} finally {
	if (browser) await browser.close();
	try {
		runPiRoam(["stop"]);
	} catch {
		// Ignore stop error if server failed to start.
	}
	rmSync(tmpDir, { recursive: true, force: true });
}
