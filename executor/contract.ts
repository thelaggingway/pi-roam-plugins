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
