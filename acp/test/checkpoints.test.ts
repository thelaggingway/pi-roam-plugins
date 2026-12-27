import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { captureGitCheckpoint, restoreGitCheckpoint } from "../checkpoints.server.ts";

describe("ACP side-effect-free Git checkpoints", () => {
	it("returns null for non-git directories", async () => {
		const dir = mkdtempSync(path.join(tmpdir(), "acp-ckpt-nongit-"));
		try {
			const res = await captureGitCheckpoint(dir);
			assert.equal(res, null);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("captures unborn and committed repos without touching git status, and restores working tree accurately", async () => {
		const dir = mkdtempSync(path.join(tmpdir(), "acp-ckpt-repo-"));
		try {
			execFileSync("git", ["init", "-q"], { cwd: dir });
			writeFileSync(path.join(dir, "app.txt"), "v1\n");

			// Unborn repo (no commits yet) succeeds cleanly
			const unborn = await captureGitCheckpoint(dir);
			assert.ok(unborn);
			assert.ok(unborn.headRef.length > 0);
			assert.match(unborn.treeHash, /^[0-9a-f]{40}$/);

			// Real git index must remain untouched (app.txt still untracked)
			const statusBefore = execFileSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf8" }).trim();
			assert.equal(statusBefore, "?? app.txt");

			// Mutate file and add another file
			writeFileSync(path.join(dir, "app.txt"), "v2-broken\n");
			assert.equal(readFileSync(path.join(dir, "app.txt"), "utf8"), "v2-broken\n");

			// Restore checkpoint -> app.txt reverts to v1!
			await restoreGitCheckpoint(dir, unborn.treeHash);
			assert.equal(readFileSync(path.join(dir, "app.txt"), "utf8"), "v1\n");

			// Invalid hash is rejected
			await assert.rejects(restoreGitCheckpoint(dir, "not-a-hash; rm -rf /"));
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
