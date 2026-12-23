import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { captureGitTreeSnapshot } from "../worker.ts";

let repoDir: string;

beforeEach(() => {
	repoDir = mkdtempSync(path.join(tmpdir(), "ckpt-git-"));
	execFileSync("git", ["init", "-q"], { cwd: repoDir });
	execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
	execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir });
	writeFileSync(path.join(repoDir, "app.txt"), "v1\n", "utf8");
	execFileSync("git", ["add", "app.txt"], { cwd: repoDir });
	execFileSync("git", ["commit", "-q", "-m", "initial"], { cwd: repoDir });
});

afterEach(() => {
	rmSync(repoDir, { recursive: true, force: true });
});

describe("checkpoints git-object snapshots", () => {
	it("captures working tree state without touching git stash or branches and restores cleanly", async () => {
		writeFileSync(path.join(repoDir, "app.txt"), "v2-uncommitted\n", "utf8");
		writeFileSync(path.join(repoDir, "extra.txt"), "brand-new\n", "utf8");

		const snap = await captureGitTreeSnapshot(async (cmd, opts) => {
			try {
				const stdout = execFileSync("sh", ["-c", cmd], { cwd: opts.cwd, encoding: "utf8" });
				return { exitCode: 0, stdout };
			} catch (err) {
				const e = err as { status?: number; stdout?: string };
				return { exitCode: e.status ?? 1, stdout: String(e.stdout ?? "") };
			}
		}, repoDir);

		assert.ok(snap !== null);
		assert.match(snap.treeHash, /^[0-9a-f]{40}$/);

		// Verify zero stash pollution.
		const stash = execFileSync("git", ["stash", "list"], { cwd: repoDir, encoding: "utf8" }).trim();
		assert.equal(stash, "");

		// Mutate working tree after snapshot.
		writeFileSync(path.join(repoDir, "app.txt"), "v3-broken\n", "utf8");
		rmSync(path.join(repoDir, "extra.txt"));

		// Restore via git read-tree --reset -u <treeHash>.
		execFileSync("git", ["read-tree", "--reset", "-u", snap.treeHash], { cwd: repoDir });
		assert.equal(readFileSync(path.join(repoDir, "app.txt"), "utf8"), "v2-uncommitted\n");
		assert.equal(readFileSync(path.join(repoDir, "extra.txt"), "utf8"), "brand-new\n");
	});
});
