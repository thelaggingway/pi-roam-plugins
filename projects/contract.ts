// Projects plugin contract: persists rich per-Project settings, local multi-repo directory
// provisioning (`<parent>/<slug>`), memory notes, and optional per-thread InstaBox VM defaults
// on top of native Pi Roam `Project` workspaces.

import {
	arr,
	bool,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { projectsPlugin } from "./plugin.ts";

export const messages = projectsPlugin.messages({
	en: {
		title: "Projects",
	},
});

export const EnvMode = oneOf("local", "instabox", "hybrid");
export type EnvMode = Static<typeof EnvMode>;

export const ExecutionTarget = oneOf("local", "instabox");
export type ExecutionTarget = Static<typeof ExecutionTarget>;

export const ProjectRepo = obj({
	fullName: str({ min: 1, max: 200 }),
	branch: str({ max: 120 }),
	subdir: str({ min: 1, max: 120 }),
});
export type ProjectRepo = Static<typeof ProjectRepo>;

export const ProjectMemoryNote = obj({
	id: str({ min: 1, max: 64 }),
	title: str({ min: 1, max: 120 }),
	body: str({ max: 6000 }),
	updatedAt: int(),
});
export type ProjectMemoryNote = Static<typeof ProjectMemoryNote>;

export const ProjectConfig = obj({
	workspace: WorkspaceId,
	icon: str({ max: 32 }),
	goal: str({ max: 8000 }),
	instructions: str({ max: 32768 }),
	pinned: bool(),
	coordinatorModel: str({ max: 240 }),
	threadModel: str({ max: 240 }),
	autoContinue: bool(),
	crossProjectRead: bool(),
	crossProjectMessage: bool(),
	envMode: EnvMode,
	folder: opt(str({ max: 512 })),
	defaultExecution: opt(ExecutionTarget),
	localFolders: arr(str({ min: 1, max: 512 }), { max: 16 }),
	instaboxMachineId: str({ max: 128 }),
	instaboxTemplate: str({ max: 120 }),
	instaboxWorkspaceRoot: str({ max: 512 }),
	instaboxGithubSecret: bool(),
	repos: arr(ProjectRepo, { max: 24 }),
	memoryNotes: arr(ProjectMemoryNote, { max: 64 }),
	updatedAt: int(),
});
export type ProjectConfig = Static<typeof ProjectConfig>;

export const RepoActionResult = obj({
	fullName: str(),
	subdir: str(),
	targetPath: str(),
	status: oneOf("cloned", "fetched", "skipped", "error"),
	detail: str(),
});
export type RepoActionResult = Static<typeof RepoActionResult>;

export const ProvisionResult = obj({
	folder: str(),
	slug: str(),
	results: arr(RepoActionResult),
});
export type ProvisionResult = Static<typeof ProvisionResult>;

export const RepoSyncPlan = obj({
	ok: bool(),
	mode: EnvMode,
	workspaceRoot: str(),
	commands: arr(str()),
	note: str(),
});
export type RepoSyncPlan = Static<typeof RepoSyncPlan>;

export const ProjectsApp = projectsPlugin.app("hub");

export const ProjectsService = projectsPlugin.remote("service", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		revision: int(),
		defaultParentDir: str(),
		configs: arr(ProjectConfig),
	},
	methods: {
		upsert: method(ProjectConfig, ProjectConfig),
		provisionLocalProject: method(
			obj({
				parentDir: str({ min: 1, max: 512 }),
				name: str({ min: 1, max: 120 }),
				repos: arr(ProjectRepo, { max: 24 }),
			}),
			ProvisionResult,
		),
		addAndCloneRepo: method(
			obj({
				workspace: WorkspaceId,
				repo: ProjectRepo,
			}),
			obj({
				config: ProjectConfig,
				result: RepoActionResult,
			}),
		),
		syncLocalRepos: method(obj({ workspace: WorkspaceId }), ProvisionResult),
		addMemoryNote: method(
			obj({
				workspace: WorkspaceId,
				title: str({ min: 1, max: 120 }),
				body: str({ max: 6000 }),
			}),
			ProjectConfig,
		),
		deleteMemoryNote: method(
			obj({
				workspace: WorkspaceId,
				id: str({ min: 1, max: 64 }),
			}),
			ProjectConfig,
		),
		remove: method(obj({ workspace: WorkspaceId }), nul()),
		planRepoSync: method(obj({ workspace: WorkspaceId }), RepoSyncPlan),
	},
});

export function defaultProjectConfig(workspace: WorkspaceId): ProjectConfig {
	return {
		workspace,
		icon: "folder",
		goal: "",
		instructions: "",
		pinned: false,
		coordinatorModel: "",
		threadModel: "",
		autoContinue: true,
		crossProjectRead: false,
		crossProjectMessage: true,
		envMode: "hybrid",
		folder: "",
		defaultExecution: "local",
		localFolders: [],
		instaboxMachineId: "",
		instaboxTemplate: "universal",
		instaboxWorkspaceRoot: "/data/workspace",
		instaboxGithubSecret: true,
		repos: [],
		memoryNotes: [],
		updatedAt: Date.now(),
	};
}
