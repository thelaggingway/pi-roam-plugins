// Shared contract for `executor`: server-proxied Executor CLI + skills bridge and owner headless login UI.

import { arr, bool, int, method, obj, opt, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { executorPlugin } from "./plugin.ts";

export const DEFAULT_EXECUTOR_HOST = "https://api.executor.sh";

export const ExecutorConfig = obj({
	host: str({ max: 300 }),
	binaryPath: str({ max: 400 }),
	profile: str({ max: 120 }),
	injectPrompt: bool(),
});
export type ExecutorConfig = Static<typeof ExecutorConfig>;

export const ExecutorStatus = obj({
	installed: bool(),
	version: str(),
	binaryPath: str(),
	authenticated: bool(),
	host: str(),
	organization: str(),
	scope: str(),
	detail: str(),
	checkedAt: int(),
});
export type ExecutorStatus = Static<typeof ExecutorStatus>;

export const ExecutorLoginState = obj({
	active: bool(),
	status: str(),
	verificationUrl: str(),
	userCode: str(),
	detail: str(),
	updatedAt: int(),
});
export type ExecutorLoginState = Static<typeof ExecutorLoginState>;

export const ExecutorCliResult = obj({
	exitCode: int(),
	stdout: str(),
	stderr: str(),
});
export type ExecutorCliResult = Static<typeof ExecutorCliResult>;

/** Safe, owner-filtered app reference metadata (never source, config, account, or credential fields). */
export const ExecutorApp = obj({
	slug: str({ min: 1, max: 80 }),
	name: str({ min: 1, max: 120 }),
	version: str({ max: 64 }),
});
export type ExecutorApp = Static<typeof ExecutorApp>;

/** On-demand discovery-only app details: tool paths and skill names, never schemas, descriptions, or content. */
export const ExecutorAppInspection = obj({
	slug: str({ min: 1, max: 80 }),
	tools: arr(str({ max: 300 }), { max: 100 }),
	skills: arr(str({ max: 100 }), { max: 100 }),
	notice: str({ max: 300 }),
});
export type ExecutorAppInspection = Static<typeof ExecutorAppInspection>;

export const ExecutorAppsRefresh = obj({
	apps: arr(ExecutorApp, { max: 200 }),
	loadedAt: int(),
	expiresAt: int(),
	notice: str({ max: 300 }),
});
export type ExecutorAppsRefresh = Static<typeof ExecutorAppsRefresh>;

/** Personal opt-in for local inline @ matching of cached app references (default off; cached only, no network on typing). */
export const ExecutorInlineApps = executorPlugin.preference<boolean>("inline-apps", {
	version: 1,
	schema: bool(),
	default: false,
});

/** Separate explicit consent for one lazy inventory refresh when inline @ opens with a missing or expired cache. */
export const ExecutorInlineRefresh = executorPlugin.preference<boolean>("inline-refresh", {
	version: 1,
	schema: bool(),
	default: false,
});

/** Owner-only server-side app inventory cache and discovery-only inspection (no raw CLI output exposed). */
export const ExecutorApps = executorPlugin.remote("apps", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({
		isOwner: bool(),
	}),
	state: {
		apps: arr(ExecutorApp, { max: 200 }),
		loadedAt: int(),
		expiresAt: int(),
	},
	methods: {
		refresh: method(obj({ lazy: opt(bool()) }), ExecutorAppsRefresh),
		inspect: method(obj({ slug: str({ min: 1, max: 80 }) }), ExecutorAppInspection),
		clear: method(obj({}), bool()),
	},
});

export const ExecutorBridge = executorPlugin.remote("bridge", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({
		isOwner: bool(),
		isWorker: bool(),
		session: opt(str()),
	}),
	state: {
		config: ExecutorConfig,
		canConfigure: bool(),
	},
	methods: {
		status: method(obj({}), ExecutorStatus),
		setConfig: method(
			obj({
				host: opt(str({ max: 300 })),
				binaryPath: opt(str({ max: 400 })),
				profile: opt(str({ max: 120 })),
				injectPrompt: opt(bool()),
			}),
			ExecutorConfig,
		),
		startLogin: method(obj({}), ExecutorLoginState),
		loginState: method(obj({}), ExecutorLoginState),
		stopLogin: method(obj({}), ExecutorLoginState),
		runCli: method(
			obj({
				subcommand: str({ min: 1, max: 32 }),
				args: arr(str({ max: 200_000 })),
				stdin: opt(str({ max: 200_000 })),
			}),
			ExecutorCliResult,
		),
	},
});
