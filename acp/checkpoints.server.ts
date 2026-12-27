// Side-effect-free Git tree snapshots and verified working-tree rewind for ACP sessions.
// Uses a temporary GIT_INDEX_FILE so the repository's real index, HEAD, and commit history are never touched.

import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const TREE_HASH_RE = /^[0-9a-f]{7,64}$/;

async function runGit(args: readonly string[], cwd: string, env?: NodeJS.ProcessEnv): Promise<string> {
	const { stdout } = await execFileAsync("git", [...args], {
		cwd,
		env: env ?? process.env,
		timeout: 15_000,
		maxBuffer: 2 * 1024 * 1024,
	});
	return stdout.trim();
}

export type CapturedCheckpoint = {
	readonly folder: string;
	readonly treeHash: string;
	readonly headRef: string;
};

/** Captures a side-effect-free git tree object of `folder`, or returns `null` if `folder` is not a Git repository. */
export async function captureGitCheckpoint(folder: string): Promise<CapturedCheckpoint | null> {
	let repoRoot: string;
	try {
		repoRoot = await runGit(["rev-parse", "--show-toplevel"], folder);
	} catch {
		return null;
	}
	if (!repoRoot) return null;

	let headRef = "unborn";
	try {
		const branch = await runGit(["symbolic-ref", "--short", "HEAD"], repoRoot);
		if (branch) headRef = branch;
	} catch {
		try {
			const sha = await runGit(["rev-parse", "--short", "HEAD"], repoRoot);
			if (sha) headRef = sha;
		} catch {
			headRef = "unborn";
		}
	}

	const tmpDir = mkdtempSync(path.join(tmpdir(), "acp-ckpt-"));
	const tmpIndex = path.join(tmpDir, "index");
	try {
		const env = { ...process.env, GIT_INDEX_FILE: tmpIndex };
		await runGit(["add", "-A"], repoRoot, env);
		const treeHash = await runGit(["write-tree"], repoRoot, env);
		if (!TREE_HASH_RE.test(treeHash)) return null;
		return { folder: repoRoot, treeHash, headRef };
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}
}

/** Rewinds `repoRoot`'s working tree and index to a previously captured git tree hash. */
export async function restoreGitCheckpoint(folder: string, treeHash: string): Promise<string> {
	if (!TREE_HASH_RE.test(treeHash)) {
		throw new Error("acp: invalid checkpoint tree hash");
	}
	const repoRoot = await runGit(["rev-parse", "--show-toplevel"], folder);
	// Verify the object exists and is a tree before touching the working directory.
	const objType = await runGit(["cat-file", "-t", treeHash], repoRoot);
	if (objType !== "tree") {
		throw new Error("acp: checkpoint object is not a git tree");
	}
	await runGit(["read-tree", "--reset", "-u", treeHash], repoRoot);
	return repoRoot;
}
