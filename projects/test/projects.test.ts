import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { owner, person, refused, testServer } from "@earendil-works/pi-roam/v1/testing";
import { defaultProjectConfig, ProjectsService } from "../contract.ts";
import {
	buildRepoSyncPlan,
	cloneOrFetchLocalRepo,
	type ExecRunner,
	provisionLocalProjectDir,
	resolveSafeParentDir,
	slugifyProjectName,
} from "../server.ts";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

describe("projects plugin local provisioning, repo cloning, and owner-only service", () => {
	it("slugifies names cleanly and rejects dangerous system parent dirs", () => {
		assert.equal(slugifyProjectName("Server Fleet"), "server-fleet");
		assert.equal(slugifyProjectName("  Pi Roam / Plugins!  "), "pi-roam-plugins");
		assert.equal(slugifyProjectName("   "), "project");
		assert.throws(() => resolveSafeParentDir("/etc"));
		assert.throws(() => resolveSafeParentDir("/"));
	});

	it("creates <parent>/<slug>, clones via gh with HTTPS git fallback, fetches existing repos, and redacts secrets", async (t) => {
		const parent = mkdtempSync(path.join(tmpdir(), "piroam-proj-test-"));
		t.after(() => rmSync(parent, { recursive: true, force: true }));

		const calls: Array<{ cmd: string; args: readonly string[] }> = [];
		const mockRunner: ExecRunner = async (cmd, args) => {
			calls.push({ cmd, args });
			if (cmd === "gh" && args[2] === "org/fallback-repo") {
				throw new Error("gh not authenticated ghp_secret123456");
			}
			if (cmd === "gh" && args[2] === "org/fail-repo") {
				throw new Error("gh error https://user:secretpass@github.com/org/fail-repo");
			}
			if (cmd === "git" && args[0] === "clone" && args[1]?.includes("fail-repo")) {
				throw new Error("git clone failed github_pat_1234567890");
			}
			// Simulate creating target/.git on successful clone.
			const target = args.at(-1);
			if (cmd === "gh") {
				const cloneTarget = args[3];
				if (cloneTarget) mkdirSync(path.join(cloneTarget, ".git"), { recursive: true });
			} else if (cmd === "git" && args[0] === "clone" && target) {
				mkdirSync(path.join(target, ".git"), { recursive: true });
			}
			return { stdout: "", stderr: "" };
		};

		const res = await provisionLocalProjectDir(
			{
				parentDir: parent,
				name: "Server Fleet",
				repos: [
					{ fullName: "org/primary-repo", branch: "", subdir: "primary-repo" },
					{ fullName: "org/fallback-repo", branch: "main", subdir: "fallback-repo" },
					{ fullName: "org/fail-repo", branch: "", subdir: "fail-repo" },
					{ fullName: "../evil", branch: "", subdir: "evil" },
				],
			},
			mockRunner,
		);

		assert.equal(res.slug, "server-fleet");
		assert.equal(res.folder, path.join(parent, "server-fleet"));
		assert.equal(existsSync(res.folder), true);
		assert.equal(res.results.length, 4);
		assert.equal(res.results[0]?.status, "cloned");
		assert.equal(res.results[1]?.status, "cloned");
		assert.match(res.results[1]?.detail ?? "", /git HTTPS/);
		assert.equal(res.results[2]?.status, "error");
		assert.ok(!res.results[2]?.detail.includes("secretpass"));
		assert.ok(!res.results[2]?.detail.includes("github_pat_1234567890"));
		assert.equal(res.results[3]?.status, "skipped");

		// Re-running on an already cloned repo fetches instead of re-cloning.
		const fetchRes = await cloneOrFetchLocalRepo(
			res.folder,
			{ fullName: "org/primary-repo", branch: "", subdir: "primary-repo" },
			mockRunner,
		);
		assert.equal(fetchRes.status, "fetched");
		assert.ok(calls.some((c) => c.cmd === "git" && c.args[0] === "-C" && c.args[2] === "fetch"));
	});

	it("builds safe deterministic InstaBox VM sync commands", () => {
		const cfg = {
			...defaultProjectConfig("01960000-0000-7000-8000-000000000001" as WorkspaceId),
			instaboxWorkspaceRoot: "/data/workspace",
			repos: [
				{ fullName: "thelaggingway/server-fleet", branch: "main", subdir: "server-fleet" },
				{ fullName: "bad repo; rm -rf /", branch: "", subdir: "bad" },
			],
		};
		const plan = buildRepoSyncPlan(cfg);
		assert.equal(plan.ok, true);
		assert.equal(plan.commands.length, 2);
		assert.match(plan.commands[1] ?? "", /thelaggingway\/server-fleet\.git/);
		assert.ok(!plan.commands.join("\n").includes("rm -rf"));
	});

	it("enforces owner-only access on ProjectsService and persists configs & memory notes", async (t) => {
		const srv = await testServer({ plugins: [REPO_ROOT] }, context);
		t.after(() => srv.close(context));

		const alice = await owner(srv, context);
		const pi = await srv.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			try {
				return await things.pi({}, ctx);
			} finally {
				things.release();
			}
		}, context);
		const bob = await person(srv, { name: "Bob", in: [pi], role: "editor" }, context);

		// Non-owner Bob is refused.
		const bobClient = await srv.client(bob, context);
		await bobClient.root(async (ctx) => {
			await refused(ctx.get(ProjectsService, {}));
		}, context);

		// Owner Alice can upsert project configs and add/remove memory notes.
		const aliceClient = await srv.client(alice, context);
		await aliceClient.root(async (ctx) => {
			const svc = await ctx.get(ProjectsService, {});
			try {
				assert.ok(svc.defaultParentDir.value.length > 0);
				const saved = await svc.upsert(
					{
						...defaultProjectConfig(pi),
						icon: "rocket",
						folder: "/tmp/demo-project",
						goal: "Ship local multi-repo projects",
					},
					ctx,
				);
				assert.equal(saved.icon, "rocket");
				assert.equal(saved.folder, "/tmp/demo-project");

				const withNote = await svc.addMemoryNote(
					{ workspace: pi, title: "Plugin boundary", body: "Never edit Pi Roam core." },
					ctx,
				);
				assert.equal(withNote.memoryNotes.length, 1);
				const noteId = withNote.memoryNotes[0]!.id;

				const afterDel = await svc.deleteMemoryNote({ workspace: pi, id: noteId }, ctx);
				assert.equal(afterDel.memoryNotes.length, 0);
			} finally {
				svc.release();
			}
		}, context);
	});
});
