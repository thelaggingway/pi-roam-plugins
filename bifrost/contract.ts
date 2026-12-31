// Bifrost dynamic ModelProvider contract: Base URL + encrypted Virtual Key -> live model & metadata discovery.

import { arr, bool, EpochMs, editor, int, method, nul, obj, Server, str, union } from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { ModelId, ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { bifrostPlugin } from "./plugin.ts";

export const BIFROST_PROVIDER = "bifrost" as ProviderTypeId;
export const BIFROST_PROVIDER_NAME = "Bifrost";

export const BifrostDashboard = bifrostPlugin.app("dashboard");

export const BifrostManager = bifrostPlugin.remote("manager", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { available: bool() },
	methods: {
		snapshot: method(obj({}), str({ max: 4_000_000 })),
		usage: method(obj({}), str({ max: 500_000 })),
		refreshAll: method(obj({}), int()),
		reconcile: method(obj({}), bool()),
		localEfforts: method(obj({}), str({ max: 4_000_000 })),
	},
});

export const BifrostConfigView = obj({
	baseUrl: str(),
	modelCount: int(),
	skippedCount: int(),
	lastError: union([str(), nul()]),
	lastCheckedAt: union([EpochMs, nul()]),
});
export type BifrostConfigView = {
	readonly baseUrl: string;
	readonly modelCount: number;
	readonly skippedCount: number;
	readonly lastError: string | null;
	readonly lastCheckedAt: EpochMs | null;
};

export const BifrostEffortEntry = obj({
	model: ModelId,
	levels: arr(str()),
});
export type BifrostEffortEntry = {
	readonly model: ModelId;
	readonly levels: string[];
};

export const BifrostKind = bifrostPlugin.thing("gateway", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	input: obj({
		baseUrl: str({ min: 1, max: 2000 }),
		attempt: AttemptId,
	}),
	state: {
		config: BifrostConfigView,
		efforts: arr(BifrostEffortEntry),
	},
	methods: {
		setBaseUrl: method(obj({ baseUrl: str({ min: 1, max: 2000 }) }), BifrostConfigView),
	},
	ticks: {
		configure: {
			label: messages.message("tickConfigure"),
			gives: ["config", "setBaseUrl"] as const,
		},
	},
});
