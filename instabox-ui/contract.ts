// The instabox contract: the API's answers cut to what the app shows, and the owner's object over them. Every shape is
// Pi's own (`shapes.ts` makes it from the API's JSON), so a field the API adds or drops never breaks the page.

import {
	arr,
	bool,
	int,
	lit,
	map,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	union,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { CHANGE_NAMES, READ_NAMES } from "./operations.ts";
import { instaboxPlugin } from "./plugin.ts";

const Id = str({ min: 1, max: 200 });
const Params = map(str({ max: 4096 }));
const Moment = union([str(), nul()]);

/** Where requests go, and as whom: the instabox CLI on this device, or, signed out, nobody (`demo`, invented data). */
export const Connection = obj({
	source: oneOf("cli", "demo"),
	api: str(),
});
export type Connection = Static<typeof Connection>;

/** The CLI's device sign-in as Pi's server runs it: the page and code to enter there while it waits. */
export const Login = union([
	obj({ state: oneOf("idle", "starting") }),
	obj({ state: lit("waiting"), url: str(), code: str() }),
	obj({ state: lit("failed"), why: str() }),
]);
export type Login = Static<typeof Login>;

/** One command of the CLI as its help says it (`cli-help.ts`). */
export const CliCommand = obj({
	path: arr(str()),
	alias: bool(),
	usage: str(),
	about: str(),
	/** Its arguments, as its usage names them. */
	takes: str(),
	/** `value` "": a switch; `many`: may be given more than once. */
	flags: arr(obj({ name: str(), value: str(), about: str(), many: bool() })),
	examples: arr(str()),
	/** It asks before it acts; `--yes` answers. */
	asks: opt(bool()),
});
export type CliCommand = Static<typeof CliCommand>;

/** A line of the CLI that was run, with the end of what it printed. */
export const CliRun = obj({
	run: str(),
	line: str(),
	state: oneOf("running", "done", "failed", "stopped"),
	code: union([int(), nul()]),
	out: str(),
	at: num(),
});
export type CliRun = Static<typeof CliRun>;

export const Lifecycle = oneOf("running", "paused", "stopped", "changing", "error");
export type Lifecycle = Static<typeof Lifecycle>;

/** Something the API says is wrong or needs watching; `severity` 1 watch, 2 concern, 3 urgent. */
export const Problem = obj({ label: str(), detail: str(), severity: int() });
export type Problem = Static<typeof Problem>;

export const Machine = obj({
	id: str(),
	name: str(),
	org: str(),
	/** The API's own state. */
	state: str(),
	lifecycle: Lifecycle,
	template: str(),
	vcpus: int(),
	memMiB: int(),
	diskGiB: int(),
	gpu: str(),
	labels: map(str()),
	user: str(),
	/** Seconds idle before it pauses; 0 never, `null` as its plan says. */
	autoPauseSeconds: union([int(), nul()]),
	maxRunMinutes: union([int(), nul()]),
	runningSince: Moment,
	createdAt: str(),
	updatedAt: str(),
	problems: arr(Problem),
	/** Whether it can be paused (a macOS machine can't). */
	pausable: bool(),
	/** Pi runs on it. */
	self: bool(),
});
export type Machine = Static<typeof Machine>;

export const Port = obj({
	machine: str(),
	port: int(),
	name: str(),
	url: str(),
	access: str(),
	protocol: str(),
	createdAt: str(),
});
export type Port = Static<typeof Port>;

export const MachineCost = obj({
	id: str(),
	name: str(),
	usd: num(),
	computeUSD: num(),
	diskUSD: num(),
	egressUSD: num(),
	runningSeconds: int(),
	deleted: bool(),
});
export type MachineCost = Static<typeof MachineCost>;

export const Fleet = obj({ machines: arr(Machine), ports: arr(Port), costs: arr(MachineCost) });
export type Fleet = Static<typeof Fleet>;

export const Sample = obj({
	at: str(),
	cpuPct: num(),
	memUsed: num(),
	memTotal: num(),
	diskUsed: num(),
	diskTotal: num(),
	netIn: num(),
	netOut: num(),
});
export type Sample = Static<typeof Sample>;

export const Logs = obj({
	console: str(),
	truncated: bool(),
	operations: arr(obj({ id: str(), type: str(), state: str(), trigger: str(), at: str(), error: str() })),
});
export type Logs = Static<typeof Logs>;

export const Files = obj({
	path: str(),
	kind: oneOf("folder", "file", "other"),
	entries: arr(obj({ name: str(), kind: str(), size: num(), modified: str() })),
	content: str(),
	binary: bool(),
	truncated: bool(),
});
export type Files = Static<typeof Files>;

export const Snapshot = obj({
	id: str(),
	name: str(),
	org: str(),
	machine: str(),
	template: str(),
	bytes: num(),
	status: str(),
	error: str(),
	createdAt: str(),
});
export type Snapshot = Static<typeof Snapshot>;

export const Usage = obj({
	org: str(),
	periodStart: str(),
	periodEnd: str(),
	costUSD: num(),
	allowanceUSD: num(),
	remainingUSD: num(),
	/** Each part that cost something, in dollars. */
	parts: arr(obj({ label: str(), usd: num() })),
	machines: int(),
	running: int(),
	snapshots: int(),
	vcpuHours: num(),
	memGiBHours: num(),
	egressGiB: num(),
	storedBytes: num(),
	costs: arr(MachineCost),
});
export type Usage = Static<typeof Usage>;

export const Org = obj({ id: str(), name: str() });
export type Org = Static<typeof Org>;

export const Action = oneOf("start", "resume", "suspend", "stop", "delete");
export type Action = Static<typeof Action>;

/** The owner's instabox account through Pi's server. A refusal of the API is a refusal of the call, in its words. */
export const Instabox = instaboxPlugin.remote("account", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		connection: Connection,
		/** Moves when the sign-in changed: everything read before is another account's. */
		revision: int(),
		login: Login,
		/** The newest first. */
		runs: arr(CliRun),
	},
	methods: {
		/** Runs the CLI's device sign-in; `login` says where to enter the code. */
		signIn: method(obj({ provider: opt(oneOf("github", "google")) })),
		cancelSignIn: method(),
		/** Signs the CLI on this device out. */
		signOut: method(),
		/** Every command the CLI on this device has. */
		commands: method(obj({}), obj({ version: str(), commands: arr(CliCommand) })),
		/** Runs a line of the CLI, `input` its stdin; what it prints comes in `runs`. */
		run: method(
			obj({ argv: arr(str({ max: 100_000 }), { max: 200 }), input: opt(str({ max: 1_000_000 })) }),
			obj({ run: str() }),
		),
		stopRun: method(obj({ run: str() })),
		/** One of the API's reads (`READS`), its credentials left out. */
		read: method(obj({ name: oneOf(...READ_NAMES), params: Params, query: opt(Params) }), obj({ answer: unknown() })),
		/**
		 * One of the API's changes (`CHANGES`). `confirm` repeats the name of what a change destroys. The answer holds a
		 * credential only where the API shows it this once.
		 */
		change: method(
			obj({ name: oneOf(...CHANGE_NAMES), params: Params, body: opt(unknown()), confirm: opt(str()) }),
			obj({ answer: unknown() }),
		),
		/** Who the sign-in is, and its workspaces. */
		who: method(obj({}), obj({ login: str(), orgs: arr(Org) })),
		fleet: method(obj({ org: Id }), Fleet),
		metrics: method(obj({ machine: Id, hours: oneOf(1, 24) }), obj({ samples: arr(Sample) })),
		logs: method(obj({ machine: Id }), Logs),
		files: method(obj({ machine: Id, path: str({ min: 1, max: 4096 }) }), Files),
		snapshots: method(obj({ org: Id }), obj({ snapshots: arr(Snapshot) })),
		usage: method(obj({ org: Id }), Usage),
		/** Tells the machine; a delete only with its id as `confirm`. Answers once the API took it, not once it's done. */
		act: method(obj({ machine: Id, action: Action, confirm: opt(str()) })),
		setAutoPause: method(obj({ machine: Id, seconds: int({ min: 0, max: 86_400 }) })),
		saveSnapshot: method(obj({ machine: Id, name: str({ min: 1, max: 100 }) })),
		deleteSnapshot: method(obj({ snapshot: Id, confirm: str() })),
		unpublish: method(obj({ machine: Id, port: int({ min: 1, max: 65_535 }) })),
	},
});

export const InstaboxApp = instaboxPlugin.app("app");
