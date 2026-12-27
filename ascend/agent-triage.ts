// Private to the worker and server. No person, caller or arbitrary triage patch crosses this boundary.
import {
	arr,
	bool,
	int,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { GROUP_CHANGE, LABELS_CHANGE, SessionGroup } from "./contract.ts";
import { ascendPlugin } from "./plugin.ts";

const status = oneOf("working", "needs", "idle", "settled");
export const ListArgs = obj({
	status: opt(status),
	label: opt(str({ max: 32 })),
	group: opt(str({ max: 60 })),
	machine: opt(str({ min: 1, max: 200 })),
	sinceMs: opt(int({ min: 0 })),
	untilMs: opt(int({ min: 0 })),
	parent: opt(SessionId),
	project: opt(WorkspaceId),
	search: opt(str({ max: 200 })),
});
export type ListArgs = Static<typeof ListArgs>;
export const Listed = obj({
	session: SessionId,
	name: str(),
	touchedAt: int(),
	machine: union([str(), nul()]),
	machineName: union([str(), nul()]),
	folder: union([str(), nul()]),
	project: union([WorkspaceId, nul()]),
	status,
	pinned: bool(),
	settled: bool(),
	snoozed: bool(),
	snoozedUntil: int(),
	group: str(),
	groupName: str(),
	labels: arr(str()),
	parent: union([SessionId, nul()]),
	children: arr(SessionId),
});
export type Listed = Static<typeof Listed>;
export const ListResult = obj({ sessions: arr(Listed) });
export const GroupsArgs = obj({
	action: oneOf("list", "create"),
	name: opt(GROUP_CHANGE.name),
	color: opt(GROUP_CHANGE.color),
});
export type GroupsArgs = Static<typeof GroupsArgs>;
export const GroupsResult = obj({ groups: arr(SessionGroup) });
export const Settle = { session: SessionId, settled: bool() };
export const Snooze = { session: SessionId, until: union([int({ min: 0 }), nul()]) };
export const Pin = { session: SessionId, pinned: bool() };
export const Group = { session: SessionId, group: union([str({ min: 1, max: 40 }), nul()]) };
export const Labels = { session: SessionId, add: opt(LABELS_CHANGE.labels), remove: opt(LABELS_CHANGE.labels) };
export const Nest = { session: SessionId, parent: union([SessionId, nul()]) };
export const Change = union([
	obj({ kind: lit("settle"), ...Settle }),
	obj({ kind: lit("snooze"), ...Snooze }),
	obj({ kind: lit("pin"), ...Pin }),
	obj({ kind: lit("group"), ...Group }),
	obj({ kind: lit("labels"), ...Labels }),
	obj({ kind: lit("nest"), ...Nest }),
]);
export type Change = Static<typeof Change>;
export const AgentTriage = ascendPlugin.remote("agent-triage", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ from: SessionId }),
	state: {},
	methods: { list: method(ListArgs, ListResult), groups: method(GroupsArgs, GroupsResult), change: method(Change) },
});
export const SmartWorker = ascendPlugin.remote("smart-worker", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ from: SessionId }),
	state: { keepWarm: bool() },
	methods: { completed: method(obj({ entry: int(), seed: str({ max: 100 }), excerpt: str({ max: 2000 }) })) },
});
export const SmartEngine = ascendPlugin.remote("smart-engine", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {},
	methods: {
		infer: method(
			obj({
				excerpt: str({ max: 2000 }),
				labelContext: opt(str({ max: 2000 })),
				choice: opt(obj({ provider: str(), model: str(), custom: opt(bool()) })),
				labelChoice: opt(obj({ provider: str(), model: str(), custom: opt(bool()) })),
				rules: opt(str({ max: 64000 })),
			}),
			obj({
				ready: bool(),
				titleIssue: opt(oneOf("unavailable", "timeout", "length", "invalid", "request")),
				title: opt(str({ max: 80 })),
				labels: opt(LABELS_CHANGE.labels),
			}),
		),
	},
});
