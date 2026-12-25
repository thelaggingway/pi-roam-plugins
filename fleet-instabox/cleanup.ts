// Fail-closed cleanup verification for `fleet.instabox`.
// Checks: active leases, git dirty working tree, untracked files, stashes, unpushed commits/branches, and reachability.
// Any failure, error, or ambiguity fails CLOSED (clean: false, quarantined: true) so cloud deletion NEVER proceeds.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { CleanupCheckResult } from "./contract.ts";

/** Result of running one shell check on the remote execution environment. */
type ShellProbe = {
	readonly ok: boolean;
	readonly exitCode: number;
	readonly stdout: string;
	readonly error?: string;
};

async function runProbe(env: ExecutionEnv, cwd: string, script: string, context: Context): Promise<ShellProbe> {
	const chunks: string[] = [];
	const ran = await env.exec(
		["sh", "-c", script],
		{
			cwd,
			onOutput: (text) => {
				chunks.push(text);
			},
		},
		context,
	);
	if (!ran.ok) {
		return { ok: false, exitCode: -1, stdout: chunks.join(""), error: ran.error.message };
	}
	return { ok: true, exitCode: ran.value.exitCode, stdout: chunks.join("") };
}

/**
 * Runs fail-closed cleanup verification against a reachable `ExecutionEnv` at `workspaceDir`.
 * Returns `clean: true` ONLY when every check executes cleanly and reports zero dirty state.
 */
export async function verifyWorkspaceClean(options: {
	readonly activeLeaseCount: number;
	readonly workspaceDir: string;
	readonly env: ExecutionEnv | undefined;
	readonly unreachableReason?: string;
	readonly context: Context;
}): Promise<CleanupCheckResult> {
	const checkedAt = Date.now();
	const reasons: string[] = [];

	if (options.activeLeaseCount > 0) {
		reasons.push(`active_leases:${options.activeLeaseCount}`);
	}

	if (options.env === undefined) {
		reasons.push(
			options.unreachableReason ? `unreachable:${options.unreachableReason}` : "unreachable:no_connection",
		);
		return {
			ok: true,
			clean: false,
			reasons,
			checkedAt,
			quarantined: true,
		};
	}

	const cwd = options.workspaceDir;

	// 1. Verify workspace directory exists and is accessible.
	const info = await options.env.fileInfo(cwd, options.context);
	if (!info.ok || info.value.kind !== "directory") {
		reasons.push(`workspace_unreadable:${info.ok ? info.value.kind : info.error.message}`);
		return { ok: true, clean: false, reasons, checkedAt, quarantined: true };
	}

	// 2. Check whether workspaceDir is inside a git repository.
	const isGit = await runProbe(options.env, cwd, "git rev-parse --is-inside-work-tree", options.context);
	if (!isGit.ok) {
		reasons.push(`git_probe_failed:${isGit.error ?? "unknown"}`);
		return { ok: true, clean: false, reasons, checkedAt, quarantined: true };
	}

	if (isGit.exitCode === 0 && isGit.stdout.trim() === "true") {
		// Status only covers this checkout. A linked worker checkout may contain private edits
		// even if every branch has an upstream. Require explicit preservation and removal first.
		const trees = await runProbe(options.env, cwd, "git worktree list --porcelain", options.context);
		if (
			!trees.ok ||
			trees.exitCode !== 0 ||
			trees.stdout.split("\n").filter((line) => line.startsWith("worktree ")).length !== 1
		)
			reasons.push("git_worktrees_require_review");
		// 2a. Dirty working tree & untracked files (porcelain v1 covers both staged/unstaged and untracked `??`).
		const status = await runProbe(
			options.env,
			cwd,
			"git status --porcelain=v1 --untracked-files=all",
			options.context,
		);
		if (!status.ok || status.exitCode !== 0) {
			reasons.push(`git_status_failed:${status.error ?? `exit_${status.exitCode}`}`);
		} else {
			const lines = status.stdout
				.split("\n")
				.map((l) => l.trimEnd())
				.filter((l) => l.length > 0);
			const untracked = lines.filter((l) => l.startsWith("??"));
			const dirty = lines.filter((l) => !l.startsWith("??"));
			if (dirty.length > 0) reasons.push(`git_dirty_working_tree:${dirty.length}`);
			if (untracked.length > 0) reasons.push(`git_untracked_files:${untracked.length}`);
		}

		// 2b. Stashes present.
		const stash = await runProbe(options.env, cwd, "git stash list", options.context);
		if (!stash.ok || stash.exitCode !== 0) {
			reasons.push(`git_stash_check_failed:${stash.error ?? `exit_${stash.exitCode}`}`);
		} else if (stash.stdout.trim().length > 0) {
			const count = stash.stdout.trim().split("\n").length;
			reasons.push(`git_stash_present:${count}`);
		}

		// 2c. Unpushed commits / local branches without upstream or ahead of remote.
		// Fail closed if `git for-each-ref` or `git rev-list` fails (never silently treat a git error as NO_BRANCHES!).
		const branchCheckScript = [
			'branches=$(git for-each-ref --format="%(refname:short)|%(upstream:short)" refs/heads) || { echo "GIT_REF_ENUM_FAILED"; exit 1; }',
			'if [ -z "$branches" ]; then echo "NO_BRANCHES"; exit 0; fi',
			'printf "%s\\n" "$branches" | while IFS="|" read -r br up; do',
			'  if [ -z "$br" ]; then continue; fi',
			'  if [ -z "$up" ]; then',
			'    echo "NO_UPSTREAM:$br"',
			"  else",
			'    if ! ahead=$(git rev-list --count "$up..$br" 2>/dev/null); then',
			'      echo "REV_LIST_ERR:$br"',
			"      exit 1",
			"    fi",
			'    if [ "$ahead" != "0" ]; then echo "AHEAD:$br:$ahead"; fi',
			"  fi",
			"done",
		].join("\n");
		const unpushed = await runProbe(options.env, cwd, branchCheckScript, options.context);
		if (
			!unpushed.ok ||
			unpushed.exitCode !== 0 ||
			unpushed.stdout.includes("GIT_REF_ENUM_FAILED") ||
			unpushed.stdout.includes("REV_LIST_ERR:")
		) {
			reasons.push(
				`git_unpushed_check_failed:${unpushed.error ?? (unpushed.stdout.trim() || `exit_${unpushed.exitCode}`)}`,
			);
		} else {
			for (const line of unpushed.stdout
				.split("\n")
				.map((l) => l.trim())
				.filter((l) => l.length > 0 && l !== "NO_BRANCHES")) {
				if (line.startsWith("NO_UPSTREAM:")) {
					reasons.push(`git_unpushed_branch:${line.slice("NO_UPSTREAM:".length)}`);
				} else if (line.startsWith("AHEAD:")) {
					reasons.push(`git_unpushed_commits:${line.slice("AHEAD:".length)}`);
				} else {
					reasons.push(`git_branch_ambiguity:${line}`);
				}
			}
		}

		// 2d. Detached HEAD check: ensure HEAD commit is present on at least one remote branch.
		const headDetached = await runProbe(
			options.env,
			cwd,
			'if ! git symbolic-ref -q HEAD >/dev/null 2>&1; then if [ -z "$(git branch -r --contains HEAD 2>/dev/null)" ]; then echo "DETACHED_UNPUSHED"; fi; fi',
			options.context,
		);
		if (!headDetached.ok || headDetached.exitCode !== 0) {
			reasons.push("git_detached_check_failed");
		} else if (headDetached.stdout.includes("DETACHED_UNPUSHED")) {
			reasons.push("git_detached_head_unpushed");
		}
	} else {
		// Non-git workspace: fail closed if any non-hidden files exist (cannot verify they were pushed!).
		const listing = await runProbe(options.env, cwd, "ls -A", options.context);
		if (!listing.ok || listing.exitCode !== 0) {
			reasons.push("non_git_workspace_unreadable");
		} else if (listing.stdout.trim().length > 0) {
			reasons.push("non_git_workspace_non_empty");
		}
	}

	const clean = reasons.length === 0;
	return {
		ok: true,
		clean,
		reasons,
		checkedAt,
		quarantined: !clean,
	};
}
