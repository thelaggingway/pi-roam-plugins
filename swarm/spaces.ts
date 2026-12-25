import {
	arr,
	bool,
	int,
	method,
	obj,
	oneOf,
	opt,
	PersonId,
	Server,
	type Static,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Box, Checkpoint, Permit, Scope } from "./access.ts";
import { swarmPlugin } from "./plugin.ts";
export const LIMIT = 15;
const id = str({ min: 1, max: 200 });
export const Effort = oneOf("medium", "high", "xhigh", "max");
export type Effort = Static<typeof Effort>;
export const Profile = obj({
	alias: str({ min: 1, max: 24 }),
	provider: id,
	model: id,
	levels: arr(Effort, { min: 1, max: 4 }),
	role: oneOf("lead", "review", "build"),
});
export type Profile = Static<typeof Profile>;
export const Policy = obj({
	name: str({ min: 1, max: 80 }),
	goal: str({ max: 4000 }),
	workspace: WorkspaceId,
	folder: str({ max: 1000 }),
	profiles: arr(Profile, { min: 1, max: 64 }),
	limit: int({ min: 1, max: LIMIT }),
});
export type Policy = Static<typeof Policy>;
export const Thread = obj({
	key: id,
	title: str({ max: 100 }),
	alias: id,
	role: oneOf("lead", "review", "build"),
	level: Effort,
	at: int(),
	archived: bool(),
	phase: oneOf("starting", "active", "idle", "uncertain", "failed"),
	target: str(),
	run: opt(str()),
	box: opt(str()),
	worktree: opt(str()),
	workspace: str(),
	kind: oneOf("pi", "acp"),
});
export type Thread = Static<typeof Thread>;
export const Space = obj({
	key: id,
	policy: Policy,
	threads: arr(Thread),
	archived: bool(),
	permit: opt(Permit),
	last: opt(Checkpoint),
	boxes: opt(arr(Box)),
	former: opt(arr(Thread)),
});
export type Space = Static<typeof Space>;
export const Board = obj({ spaces: arr(Space) });
export type Board = Static<typeof Board>;
export const Dispatch = obj({
	space: id,
	role: oneOf("build", "review"),
	alias: str({ max: 24 }),
	complex: bool(),
	title: str({ min: 1, max: 100 }),
	text: str({ min: 1, max: 32000 }),
});
export const Spaces = swarmPlugin.remote("spaces", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: { board: Board },
	methods: {
		create: method(Policy, obj({ key: id })),
		dispatch: method(Dispatch, obj({ key: id })),
		refresh: method(obj({})),
		round: method(
			obj({
				space: id,
				grant: opt(id),
				development: opt(bool()),
				objective: str({ min: 1, max: 8000 }),
				max: int({ min: 1, max: LIMIT }),
			}),
		),
		authorize: method(obj({ space: id, lead: id, scope: Scope })),
		revoke: method(obj({ space: id })),
		replaceLead: method(obj({ space: id, lead: id, profile: Profile })),
		recover: method(obj({ space: id })),
		cancelRound: method(obj({ space: id })),
		archive: method(obj({ space: id, thread: str({ max: 200 }), archived: bool() })),
		stop: method(obj({ space: id, thread: id })),
	},
});
