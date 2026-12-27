// Projects server facet: SQLite-backed per-Project settings, memory notes, deterministic zero-LLM
// local multi-repo directory provisioning (`<parent>/<slug>` via `gh` / `git`), and optional VM sync plans.

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
	allow,
	type Context,
	constant,
	defineFacet,
	deny,
	invalid,
	method,
	nul,
	obj,
	query,
	str,
	type Tx,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerKey, OwnerAccess } from "@earendil-works/pi-roam/v1/server";
import {
	defaultProjectConfig,
	ProjectConfig,
	type ProjectRepo,
	ProjectsService,
	type ProvisionResult,
	type RepoActionResult,
	type RepoSyncPlan,
} from "./contract.ts";
import { projectsPlugin } from "./plugin.ts";

const execFileAsync = promisify(execFile);

const ConfigTable = projectsPlugin.table("project-configs", {
	version: 1,
	columns: {
		workspace: WorkspaceId,
		payload: str(),
	},
	key: ["workspace"],
});

const ProjectStore = projectsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		ensureLoaded: method(obj({}), nul()),
		put: method(ProjectConfig, ProjectConfig),
		remove: method(obj({ workspace: WorkspaceId }), nul()),
	},
});

export const SAFE_REPO_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/;
export const SAFE_SUBDIR = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
export const SAFE_BRANCH = /^[A-Za-z0-9_./-]*$/;

const FORBIDDEN_PARENTS = new Set([
	"/",
	"/bin",
	"/boot",
	"/dev",
	"/etc",
	"/lib",
	"/proc",
	"/sbin",
	"/sys",
	"/usr",
	"/var",
]);

export function slugifyProjectName(raw: string): string {
	const slug = raw
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 64);
	return slug || "project";
}

export function resolveSafeParentDir(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) throw invalid("args", "Parent directory is required.");
	const expanded =
		trimmed === "~" ? homedir() : trimmed.startsWith("~/") ? path.join(homedir(), trimmed.slice(2)) : trimmed;
	const resolved = path.resolve(expanded);
	if (FORBIDDEN_PARENTS.has(resolved)) {
		throw invalid("args", `Refusing to create a project inside system directory: ${resolved}`);
	}
	return resolved;
}

export function detectDefaultParentDir(): string {
	const home = homedir();
	for (const candidate of ["workspace", "Workspace", "projects", "Projects", "code", "Work"]) {
		const full = path.join(home, candidate);
		if (existsSync(full)) return full;
	}
	return path.join(home, "projects");
}

function augmentedHostEnv(): NodeJS.ProcessEnv {
	const home = homedir();
	const extra = [
		path.join(home, ".local", "share", "mise", "shims"),
		path.join(home, ".local", "bin"),
		"/usr/local/bin",
		"/usr/bin",
		"/bin",
	];
	const current = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
	const merged = [...new Set([...extra, ...current])].join(path.delimiter);
	return { ...process.env, PATH: merged, GIT_TERMINAL_PROMPT: "0" };
}

function redactGitOutput(raw: string): string {
	return raw
		.replace(/https?:\/\/[^@\s]+@/gi, "https://[REDACTED]@")
		.replace(/gh[pousr]_[A-Za-z0-9_]+/g, "[REDACTED]")
		.replace(/github_pat_[A-Za-z0-9_]+/g, "[REDACTED]")
		.trim()
		.slice(0, 260);
}

export type ExecRunner = (
	cmd: string,
	args: readonly string[],
	opts: { cwd: string; env: NodeJS.ProcessEnv; timeout: number },
) => Promise<{ stdout: string; stderr: string }>;

const defaultExecRunner: ExecRunner = async (cmd, args, opts) => {
	const res = await execFileAsync(cmd, [...args], {
		cwd: opts.cwd,
		env: opts.env,
		timeout: opts.timeout,
		maxBuffer: 2 * 1024 * 1024,
	});
	return { stdout: String(res.stdout ?? ""), stderr: String(res.stderr ?? "") };
};

export async function cloneOrFetchLocalRepo(
	projectDir: string,
	repo: ProjectRepo,
	runner: ExecRunner = defaultExecRunner,
): Promise<RepoActionResult> {
	if (!SAFE_REPO_NAME.test(repo.fullName) || !SAFE_SUBDIR.test(repo.subdir) || !SAFE_BRANCH.test(repo.branch)) {
		return {
			fullName: repo.fullName,
			subdir: repo.subdir,
			targetPath: "",
			status: "skipped",
			detail: "Skipped invalid repository name, subdirectory, or branch.",
		};
	}
	if (repo.subdir === "." || repo.subdir === "..") {
		return {
			fullName: repo.fullName,
			subdir: repo.subdir,
			targetPath: "",
			status: "skipped",
			detail: "Skipped unsafe subdirectory name.",
		};
	}
	const targetPath = path.join(projectDir, repo.subdir);
	const env = augmentedHostEnv();

	if (existsSync(path.join(targetPath, ".git"))) {
		try {
			await runner("git", ["-C", targetPath, "fetch", "--all", "--prune"], {
				cwd: projectDir,
				env,
				timeout: 90_000,
			});
			return {
				fullName: repo.fullName,
				subdir: repo.subdir,
				targetPath,
				status: "fetched",
				detail: "Fetched latest refs from origin.",
			};
		} catch (err) {
			const detail = redactGitOutput(err instanceof Error ? err.message : String(err));
			return { fullName: repo.fullName, subdir: repo.subdir, targetPath, status: "error", detail };
		}
	}

	if (existsSync(targetPath)) {
		return {
			fullName: repo.fullName,
			subdir: repo.subdir,
			targetPath,
			status: "skipped",
			detail: "Directory already exists and is not a git repository.",
		};
	}

	// Prefer `gh repo clone` so private repos authenticated via host `gh auth login` work seamlessly.
	const ghArgs = ["repo", "clone", repo.fullName, targetPath];
	if (repo.branch) ghArgs.push("--", "-b", repo.branch);
	try {
		await runner("gh", ghArgs, { cwd: projectDir, env, timeout: 120_000 });
		return {
			fullName: repo.fullName,
			subdir: repo.subdir,
			targetPath,
			status: "cloned",
			detail: repo.branch ? `Cloned via gh (branch ${repo.branch}).` : "Cloned via gh.",
		};
	} catch (ghErr) {
		// Fall back to plain HTTPS `git clone` for public repos or hosts without `gh` auth.
		const gitUrl = `https://github.com/${repo.fullName}.git`;
		const gitArgs = ["clone"];
		if (repo.branch) gitArgs.push("-b", repo.branch);
		gitArgs.push(gitUrl, targetPath);
		try {
			await runner("git", gitArgs, { cwd: projectDir, env, timeout: 120_000 });
			return {
				fullName: repo.fullName,
				subdir: repo.subdir,
				targetPath,
				status: "cloned",
				detail: repo.branch ? `Cloned via git HTTPS (branch ${repo.branch}).` : "Cloned via git HTTPS.",
			};
		} catch (gitErr) {
			const msg = redactGitOutput(
				`${ghErr instanceof Error ? ghErr.message : String(ghErr)} | ${gitErr instanceof Error ? gitErr.message : String(gitErr)}`,
			);
			return {
				fullName: repo.fullName,
				subdir: repo.subdir,
				targetPath,
				status: "error",
				detail: msg || "Clone failed. Check repo access or run gh auth login on the host.",
			};
		}
	}
}

export async function provisionLocalProjectDir(
	input: { readonly parentDir: string; readonly name: string; readonly repos: readonly ProjectRepo[] },
	runner: ExecRunner = defaultExecRunner,
): Promise<ProvisionResult> {
	const parent = resolveSafeParentDir(input.parentDir);
	const slug = slugifyProjectName(input.name);
	const folder = path.join(parent, slug);
	mkdirSync(folder, { recursive: true });

	const results: RepoActionResult[] = [];
	for (const repo of input.repos) {
		results.push(await cloneOrFetchLocalRepo(folder, repo, runner));
	}
	return { folder, slug, results };
}

export function buildRepoSyncPlan(cfg: ProjectConfig): RepoSyncPlan {
	const root = cfg.instaboxWorkspaceRoot.trim() || "/data/workspace";
	if (cfg.repos.length === 0) {
		return {
			ok: true,
			mode: cfg.envMode,
			workspaceRoot: root,
			commands: [],
			note: "No GitHub repositories attached to this project yet.",
		};
	}
	const commands: string[] = [`mkdir -p ${JSON.stringify(root)}`];
	for (const repo of cfg.repos) {
		if (!SAFE_REPO_NAME.test(repo.fullName) || !SAFE_SUBDIR.test(repo.subdir) || !SAFE_BRANCH.test(repo.branch)) {
			continue;
		}
		const target = `${root.replace(/\/+$/, "")}/${repo.subdir}`;
		const branchFlag = repo.branch ? ` -b ${JSON.stringify(repo.branch)}` : "";
		const url = `https://github.com/${repo.fullName}.git`;
		commands.push(
			`if [ -d ${JSON.stringify(`${target}/.git`)} ]; then git -C ${JSON.stringify(target)} fetch --all --prune; else git clone${branchFlag} ${JSON.stringify(url)} ${JSON.stringify(target)}; fi`,
		);
	}
	const note = cfg.instaboxGithubSecret
		? `Prepared deterministic zero-LLM clone/fetch for ${cfg.repos.length} repo${cfg.repos.length === 1 ? "" : "s"} under ${root} using InstaBox Org Secret HTTPS proxy (no raw GitHub tokens stored in Pi Roam).`
		: `Prepared public HTTPS clone/fetch for ${cfg.repos.length} repo${cfg.repos.length === 1 ? "" : "s"} under ${root}. Enable InstaBox GitHub Org Secret for private repos.`;
	return { ok: true, mode: cfg.envMode, workspaceRoot: root, commands, note };
}

export default defineFacet((host) => {
	const cache = new Map<WorkspaceId, ProjectConfig>();
	const listeners = new Set<() => void>();
	const notify = () => {
		for (const fn of listeners) fn();
	};

	host.serve(ProjectStore, (_params, object) => {
		const table = object.table(ConfigTable);
		let hydrated = false;

		const hydrate = async (ctx: Context) => {
			if (hydrated) return;
			for await (const raw of table.rows(query(ConfigTable), ctx)) {
				const row = raw as { workspace: WorkspaceId; payload: string };
				try {
					const parsed = JSON.parse(row.payload) as Partial<ProjectConfig>;
					cache.set(row.workspace, {
						...defaultProjectConfig(row.workspace),
						...parsed,
						workspace: row.workspace,
					});
				} catch {
					// Ignore malformed historical rows.
				}
			}
			hydrated = true;
			notify();
		};

		object.open(
			async (ctx) => {
				await hydrate(ctx);
			},
			() => {},
		);

		const putRow = async (cfg: ProjectConfig, tx: Tx) => {
			tx.put(table, { workspace: cfg.workspace, payload: JSON.stringify(cfg) } as unknown as Parameters<
				typeof tx.put
			>[1]);
		};

		return {
			ensureLoaded: async (_args, ctx) => {
				await hydrate(ctx);
				return null;
			},
			put: async (cfg, ctx) => {
				const next: ProjectConfig = { ...cfg, updatedAt: Date.now() };
				await object.tx((tx) => putRow(next, tx), ctx);
				cache.set(next.workspace, next);
				notify();
				return next;
			},
			remove: async ({ workspace }, ctx) => {
				await object.tx(async (tx) => {
					tx.delete(table, { workspace });
				}, ctx);
				cache.delete(workspace);
				notify();
				return null;
			},
		};
	});

	host.serve(
		ProjectsService,
		(_params, _principal, _admission, object) => {
			const store = object.get(ProjectStore, {});
			const rev = object.writable(0);
			const bump = () => rev.set(rev.value + 1);
			listeners.add(bump);
			object.open(
				async (ctx) => {
					await store.ensureLoaded({}, ctx);
					bump();
				},
				() => {
					listeners.delete(bump);
				},
			);

			return {
				revision: object.derive([rev], ([n]) => n),
				defaultParentDir: constant(detectDefaultParentDir()),
				configs: object.derive([rev], () => [...cache.values()].sort((a, b) => b.updatedAt - a.updatedAt)),
				upsert: async (cfg, ctx) => await store.put(cfg, ctx),
				provisionLocalProject: async (args) => await provisionLocalProjectDir(args),
				addAndCloneRepo: async ({ workspace, repo }, ctx) => {
					await store.ensureLoaded({}, ctx);
					const current = cache.get(workspace) ?? defaultProjectConfig(workspace);
					const exists = current.repos.some((r) => r.fullName === repo.fullName);
					const nextRepos = exists ? current.repos : [...current.repos, repo];
					const saved = await store.put({ ...current, repos: nextRepos }, ctx);
					const baseFolder = (saved.folder || saved.localFolders[0] || "").trim();
					if (!baseFolder) {
						return {
							config: saved,
							result: {
								fullName: repo.fullName,
								subdir: repo.subdir,
								targetPath: "",
								status: "skipped",
								detail: "Saved to project. Set a local project folder to clone on This device.",
							},
						};
					}
					const resolved = resolveSafeParentDir(baseFolder);
					mkdirSync(resolved, { recursive: true });
					const result = await cloneOrFetchLocalRepo(resolved, repo);
					return { config: saved, result };
				},
				syncLocalRepos: async ({ workspace }, ctx) => {
					await store.ensureLoaded({}, ctx);
					const current = cache.get(workspace) ?? defaultProjectConfig(workspace);
					const baseFolder = (current.folder || current.localFolders[0] || "").trim();
					if (!baseFolder) {
						throw invalid("args", "Set a local project folder before cloning or fetching repositories.");
					}
					const resolved = resolveSafeParentDir(baseFolder);
					mkdirSync(resolved, { recursive: true });
					const results: RepoActionResult[] = [];
					for (const repo of current.repos) {
						results.push(await cloneOrFetchLocalRepo(resolved, repo));
					}
					return { folder: resolved, slug: path.basename(resolved), results };
				},
				addMemoryNote: async ({ workspace, title, body }, ctx) => {
					await store.ensureLoaded({}, ctx);
					const current = cache.get(workspace) ?? defaultProjectConfig(workspace);
					const note = {
						id: randomUUID().slice(0, 12),
						title: title.trim(),
						body: body.trim(),
						updatedAt: Date.now(),
					};
					const next: ProjectConfig = {
						...current,
						memoryNotes: [note, ...current.memoryNotes].slice(0, 64),
					};
					return await store.put(next, ctx);
				},
				deleteMemoryNote: async ({ workspace, id }, ctx) => {
					await store.ensureLoaded({}, ctx);
					const current = cache.get(workspace) ?? defaultProjectConfig(workspace);
					const next: ProjectConfig = {
						...current,
						memoryNotes: current.memoryNotes.filter((n) => n.id !== id),
					};
					return await store.put(next, ctx);
				},
				remove: async ({ workspace }, ctx) => await store.remove({ workspace }, ctx),
				planRepoSync: async ({ workspace }, ctx) => {
					await store.ensureLoaded({}, ctx);
					const cfg = cache.get(workspace) ?? defaultProjectConfig(workspace);
					return buildRepoSyncPlan(cfg);
				},
			};
		},
		{
			admit: (_params, principal, object) => {
				if (principal.kind !== "person") return constant(deny("Only the Pi owner can manage Projects."));
				const access = object.get(OwnerAccess, { callerKey: callerKey(principal) });
				return object.derive([access.owner], ([owner]) =>
					owner === true ? allow({}) : deny("Only the Pi owner can manage Projects."),
				);
			},
		},
	);
});
