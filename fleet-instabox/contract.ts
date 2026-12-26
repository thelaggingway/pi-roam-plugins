// Public contract of `fleet.instabox` (`./contract`): registers InstaBox cloud sandboxes as first-class Pi Roam
// execution machines (`Machine` v1) and provides the seeded fleet controller anchor thing.

import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Problem,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { messages } from "./messages.ts";
import { instaboxPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** Cloud lifecycle state tracked independently of Pi Roam's binary `MachineStatus`. */
export const CloudState = oneOf("running", "suspended", "stopped", "provisioning", "quarantined", "unknown");

/** Cloud lifecycle state (see `CloudState`). */
export type CloudState = Static<typeof CloudState>;

/** Fail-closed cleanup verification and deletion lifecycle state. */
export const CleanupStatus = oneOf("idle", "unverified", "settled", "clean", "dirty", "quarantined", "deleted");

/** Fail-closed cleanup status (see `CleanupStatus`). */
export type CleanupStatus = Static<typeof CleanupStatus>;

/** Standard InstaBox template presets for provisioning execution sandboxes. */
export const INSTABOX_TEMPLATE_PRESETS = [
	{ value: "universal", label: "universal — Dev tools, Docker, Node/Bun/Go/Rust/Python (recommended)" },
	{ value: "agent-browser", label: "agent-browser — universal + Xfce desktop & Chromium" },
	{ value: "t3", label: "t3 — universal + T3 Code server" },
	{ value: "minimal", label: "minimal — git, curl, C toolchain, Python, Node" },
	{ value: "base", label: "base — Small dev box" },
	{ value: "mini", label: "mini — 1 vCPU · 2 GB Debian" },
	{ value: "custom", label: "Custom template ID…" },
] as const;

/** Standard InstaBox CPU/RAM size presets matching `POST /v1/machines` (`vcpus`, `memMiB`). */
export const INSTABOX_SIZE_PRESETS = [
	{ value: "", label: "Default (4 vCPU · 8 GB)", vcpus: undefined, memMiB: undefined },
	{ value: "2/4096", label: "Small (2 vCPU · 4 GB)", vcpus: 2, memMiB: 4096 },
	{ value: "4/8192", label: "Standard (4 vCPU · 8 GB)", vcpus: 4, memMiB: 8192 },
	{ value: "8/16384", label: "Large (8 vCPU · 16 GB)", vcpus: 8, memMiB: 16384 },
	{ value: "16/32768", label: "XL (16 vCPU · 32 GB)", vcpus: 16, memMiB: 32768 },
] as const;

/** What making an `InstaboxMachineKind` accepts: attach an existing sandbox or provision a new one. */
export const InstaboxMachineInput = obj({
	mode: oneOf("attach", "provision"),
	machineId: opt(str({ min: 1, max: 200 })),
	machineName: opt(str({ min: 1, max: 200 })),
	snapshotId: opt(str({ min: 1, max: 200 })),
	template: opt(str({ min: 1, max: 200 })),
	vcpus: opt(int({ min: 1, max: 64 })),
	memMiB: opt(int({ min: 512, max: 262_144 })),
	autoSuspendSeconds: opt(int({ min: 0, max: 86_400 })),
	workspaceDir: opt(str({ min: 1, max: 4096 })),
	labels: opt(arr(str({ min: 1, max: 200 }), { max: 32 })),
	boundSessionId: opt(str({ min: 1, max: 200 })),
});

/** Input for creating an InstaBox execution machine (see `InstaboxMachineInput`). */
export type InstaboxMachineInput = Static<typeof InstaboxMachineInput>;

/** Result of fail-closed cleanup verification (`verifyCleanup`). */
export const CleanupCheckResult = obj({
	ok: bool(),
	clean: bool(),
	reasons: arr(str()),
	checkedAt: int(),
	quarantined: bool(),
});

/** Result of fail-closed cleanup verification (see `CleanupCheckResult`). */
export type CleanupCheckResult = Static<typeof CleanupCheckResult>;

/** Result of `settle`: when settlement was recorded and when deletion becomes eligible. */
export const SettleResult = obj({
	settledAt: int(),
	deleteEligibleAt: int(),
});

/** Result of `settle` (see `SettleResult`). */
export type SettleResult = Static<typeof SettleResult>;

/** Result of `requestDelete`: never deletes in audit-only mode or before the safety gate passes. */
export const DeleteResult = obj({
	deleted: bool(),
	auditOnly: bool(),
	reason: str(),
});

/** Result of `requestDelete` (see `DeleteResult`). */
export type DeleteResult = Static<typeof DeleteResult>;

/**
 * An InstaBox cloud sandbox registered as a Pi Roam execution machine (`Machine` v1).
 *
 * - `status` (`ready | unavailable`) comes from `Machine` (plain state).
 * - Rich cloud lifecycle state and mutating lifecycle methods are gated under `manage` (people only, Admin+)
 *   AND enforced owner-only on the server. Agents holding `work` never receive destructive cloud mutations.
 */
export const InstaboxMachineKind = instaboxPlugin.thing("machine", {
	implements: Machine,
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: {
		cloudState: CloudState,
		machineId: str(),
		machineName: str(),
		snapshotId: str(),
		template: str(),
		autoSuspendSeconds: int(),
		workspaceDir: str(),
		boundSessionId: str(),
		activeLeaseCount: int(),
		settledAt: int(),
		deleteEligibleAt: int(),
		quarantineReason: str(),
		cleanupStatus: CleanupStatus,
		generation: int(),
		problem: union([Problem, nul()]),
	},
	methods: {
		/** Explicitly wakes a suspended/stopped sandbox (owner-only). */
		wake: method(undefined, CloudState),
		prepareThread: method(obj({ shared: bool(), repo: str({ max: 4096 }) }), str()),
		/** Invalidates connections and suspends the sandbox (owner-only). */
		pause: method(undefined, CloudState),
		/** Passively refreshes cloud state via GET without waking the sandbox (owner-only). */
		refresh: method(undefined, CloudState),
		/** Binds or unbinds (empty string) the single allowed session for this box (owner-only). */
		bindSession: method(obj({ sessionId: str({ max: 200 }) }), str()),
		/** Marks the box settled and starts the configurable deletion eligibility clock (owner-only). */
		settle: method(obj({ gracePeriodMs: opt(int({ min: 0, max: 30 * 86_400_000 })) }), SettleResult),
		/** Cancels settlement and clears quarantine so the box can resume work (owner-only). */
		reopen: method(undefined, CloudState),
		/** Runs fail-closed cleanup checks (leases, git state, reachability) without deleting (owner-only). */
		verifyCleanup: method(undefined, CleanupCheckResult),
		/** Requests cloud deletion; enforces audit-only default, grace window, clean verification, and X-Confirm-Delete (owner-only). */
		requestDelete: method(obj({ confirmMachineId: opt(str({ max: 200 })) }), DeleteResult),
	},
	ticks: {
		manage: {
			label: messages.message("tickManage"),
			for: "people",
			gives: [
				"cloudState",
				"machineId",
				"machineName",
				"snapshotId",
				"template",
				"autoSuspendSeconds",
				"workspaceDir",
				"boundSessionId",
				"activeLeaseCount",
				"settledAt",
				"deleteEligibleAt",
				"quarantineReason",
				"cleanupStatus",
				"generation",
				"problem",
				"wake",
				"prepareThread",
				"pause",
				"refresh",
				"bindSession",
				"settle",
				"reopen",
				"verifyCleanup",
				"requestDelete",
			],
			atLeast: admin,
		},
	},
	input: InstaboxMachineInput,
});

/** An InstaBox machine thing's ID. */
export type InstaboxMachineId = IdOf<typeof InstaboxMachineKind>;

/** Schema for an InstaBox machine thing's ID. */
export const InstaboxMachineId = str<InstaboxMachineId>();

/**
 * Seeded singleton thing anchoring fleet controller settings and Pi's server-only `Secrets` vault binding.
 */
export const InstaboxControllerKind = instaboxPlugin.thing("controller", {
	version: 1,
	seed: { name: "InstaBox Fleet", input: {} },
	input: obj({}),
	ticks: {
		view: { label: messages.message("controllerTitle"), atLeast: admin, for: "people", gives: [] },
	},
});

/** The seeded InstaBox fleet controller thing's ID. */
export type InstaboxControllerId = IdOf<typeof InstaboxControllerKind>;
