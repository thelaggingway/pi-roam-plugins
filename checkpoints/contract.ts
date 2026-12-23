// Shared contract for `checkpoints`: per-turn side-effect-free git-object workspace snapshots and rewind.

import {
	arr,
	bool,
	EpochMs,
	int,
	method,
	obj,
	opt,
	Server,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { checkpointsPlugin } from "./plugin.ts";

export const CheckpointEntry = obj({
	id: str({ min: 1, max: 120 }),
	session: SessionId,
	conversation: str({ max: 120 }),
	at: EpochMs,
	folder: str({ max: 1000 }),
	treeHash: str({ min: 7, max: 64 }),
	headRef: str({ max: 120 }),
	triggerTool: str({ max: 120 }),
	label: str({ max: 300 }),
});
export type CheckpointEntry = Static<typeof CheckpointEntry>;

export const SessionCheckpoints = checkpointsPlugin.remote("session-checkpoints", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({ isWorker: bool(), canManage: bool() }),
	state: {
		revision: int(),
	},
	methods: {
		list: method(obj({ limit: opt(int({ min: 1, max: 200 })) }), arr(CheckpointEntry)),
		record: method(CheckpointEntry, CheckpointEntry),
		clear: method(obj({}), bool()),
	},
});
