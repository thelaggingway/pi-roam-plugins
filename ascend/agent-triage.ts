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
	SessionId,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { LABELS_CHANGE } from "./contract.ts";
import { ascendPlugin } from "./plugin.ts";

const status = oneOf("working", "needs", "idle", "settled");
export const ListArgs = obj({
	status: opt(status),
	label: opt(str({ max: 32 })),
	group: opt(str({ max: 40 })),
	project: opt(WorkspaceId),
	search: opt(str({ max: 200 })),
});
export type ListArgs = Static<typeof ListArgs>;
export const Listed = obj({
	session: SessionId,
	name: str(),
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
	methods: { list: method(ListArgs, ListResult), change: method(Change) },
});
