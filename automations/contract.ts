// Shared contract for `automations`: 24/7 host-scheduled agent runs with dual-timezone support,
// model/provider/thinking choice, folder or InstaBox VM targeting, and run history.

import {
	arr,
	bool,
	EpochMs,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	Server,
	SessionId,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { automationsPlugin } from "./plugin.ts";

export const AutomationScheduleSchema = union([
	obj({
		type: oneOf("fixed_time"),
		timeOfDay: str({ min: 4, max: 5 }),
		weekdays: arr(int({ min: 0, max: 6 })),
	}),
	obj({
		type: oneOf("interval"),
		everyMinutes: int({ min: 5, max: 43_200 }),
	}),
	obj({
		type: oneOf("once"),
		runAtMs: EpochMs,
	}),
]);
export type AutomationScheduleSchema = Static<typeof AutomationScheduleSchema>;

export const AutomationModelConfig = obj({
	provider: str({ max: 120 }),
	model: str({ max: 200 }),
	thinking: str({ max: 40 }),
});
export type AutomationModelConfig = Static<typeof AutomationModelConfig>;

export const AutomationTargetConfig = obj({
	/** `"location"` runs on an existing machine/folder (or This device scratch if blank); `"instabox-new"` provisions a fresh InstaBox VM per run. */
	mode: oneOf("location", "instabox-new"),
	/** Optional target project/workspace ID (blank = Pi root). */
	workspace: str({ max: 120 }),
	/** Machine ID when mode is `"location"` (blank = This device / default). */
	machine: str({ max: 200 }),
	/** Folder path on the machine (blank = scratch/default folder). */
	folder: str({ max: 1000 }),
	/** Optional InstaBox template override when mode is `"instabox-new"` (blank = Fleet default template/snapshot). */
	instaboxTemplate: str({ max: 120 }),
	/** Optional InstaBox snapshot ID override when mode is `"instabox-new"`. */
	instaboxSnapshotId: str({ max: 160 }),
});
export type AutomationTargetConfig = Static<typeof AutomationTargetConfig>;

export const AutomationRecord = obj({
	id: str({ min: 1, max: 120 }),
	name: str({ min: 1, max: 160 }),
	description: str({ max: 400 }),
	prompt: str({ min: 1, max: 50_000 }),
	enabled: bool(),
	/** Primary IANA timezone (default `Australia/Sydney`). */
	timezone: str({ min: 1, max: 100 }),
	/** Secondary display IANA timezone (default `Asia/Kolkata`). */
	secondaryTimezone: str({ min: 1, max: 100 }),
	schedule: AutomationScheduleSchema,
	model: union([AutomationModelConfig, nul()]),
	target: AutomationTargetConfig,
	/** `"new"` spawns a fresh session per run; `"reuse"` sends into `reuseSessionId` (or creates it on first run). */
	sessionMode: oneOf("new", "reuse"),
	reuseSessionId: str({ max: 120 }),
	ownerPerson: PersonId,
	ownerName: str({ max: 160 }),
	nextRunAt: union([EpochMs, nul()]),
	lastRunAt: union([EpochMs, nul()]),
	lastRunStatus: oneOf("never", "launched", "error"),
	lastRunError: str({ max: 600 }),
	lastSessionId: str({ max: 120 }),
	runCount: int({ min: 0 }),
	createdAt: EpochMs,
	updatedAt: EpochMs,
});
export type AutomationRecord = Static<typeof AutomationRecord>;

export const AutomationRunRecord = obj({
	id: str({ min: 1, max: 120 }),
	automationId: str({ min: 1, max: 120 }),
	automationName: str({ max: 160 }),
	trigger: oneOf("schedule", "manual", "agent"),
	startedAt: EpochMs,
	finishedAt: EpochMs,
	status: oneOf("launched", "error"),
	sessionId: str({ max: 120 }),
	machineId: str({ max: 200 }),
	error: str({ max: 600 }),
});
export type AutomationRunRecord = Static<typeof AutomationRunRecord>;

export const AutomationCreateInput = obj({
	name: str({ min: 1, max: 160 }),
	description: opt(str({ max: 400 })),
	prompt: str({ min: 1, max: 50_000 }),
	enabled: opt(bool()),
	timezone: opt(str({ min: 1, max: 100 })),
	secondaryTimezone: opt(str({ min: 1, max: 100 })),
	schedule: AutomationScheduleSchema,
	model: opt(union([AutomationModelConfig, nul()])),
	target: opt(AutomationTargetConfig),
	sessionMode: opt(oneOf("new", "reuse")),
	reuseSessionId: opt(str({ max: 120 })),
});
export type AutomationCreateInput = Static<typeof AutomationCreateInput>;

export const AutomationUpdateInput = obj({
	id: str({ min: 1, max: 120 }),
	name: opt(str({ min: 1, max: 160 })),
	description: opt(str({ max: 400 })),
	prompt: opt(str({ min: 1, max: 50_000 })),
	enabled: opt(bool()),
	timezone: opt(str({ min: 1, max: 100 })),
	secondaryTimezone: opt(str({ min: 1, max: 100 })),
	schedule: opt(AutomationScheduleSchema),
	model: opt(union([AutomationModelConfig, nul()])),
	target: opt(AutomationTargetConfig),
	sessionMode: opt(oneOf("new", "reuse")),
	reuseSessionId: opt(str({ max: 120 })),
});
export type AutomationUpdateInput = Static<typeof AutomationUpdateInput>;

export const AutomationsHub = automationsPlugin.remote("hub", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({
		isOwner: bool(),
		isWorker: bool(),
		person: opt(PersonId),
		personName: opt(str()),
		session: opt(SessionId),
	}),
	state: {
		tasks: arr(AutomationRecord),
		canManage: bool(),
		revision: int(),
	},
	methods: {
		listTasks: method(obj({}), arr(AutomationRecord)),
		create: method(AutomationCreateInput, AutomationRecord),
		update: method(AutomationUpdateInput, AutomationRecord),
		remove: method(obj({ id: str({ min: 1, max: 120 }) }), bool()),
		runNow: method(
			obj({ id: str({ min: 1, max: 120 }), trigger: opt(oneOf("manual", "agent")) }),
			AutomationRunRecord,
		),
		listRuns: method(
			obj({ automationId: opt(str({ max: 120 })), limit: opt(int({ min: 1, max: 100 })) }),
			arr(AutomationRunRecord),
		),
		listWorkspaces: method(obj({}), arr(obj({ id: WorkspaceId, name: str() }))),
	},
});

export const AutomationsApp = automationsPlugin.app("dashboard");
