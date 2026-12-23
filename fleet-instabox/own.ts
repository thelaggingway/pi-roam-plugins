// Private cross-facet contracts for `fleet.instabox` (never exported in package.json).

import {
	arr,
	bool,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { CloudState, InstaboxMachineId } from "./contract.ts";
import { instaboxPlugin } from "./plugin.ts";

/** Default 48-hour deletion grace window (in milliseconds). */
export const DEFAULT_DELETE_GRACE_MS = 48 * 60 * 60 * 1000;

/** Default idle auto-suspend timeout (seconds). */
export const DEFAULT_AUTO_SUSPEND_SECONDS = 600;

/** Default workspace directory inside an InstaBox VM. */
export const DEFAULT_WORKSPACE_DIR = "/data/workspace";

/** Default InstaBox sandbox template (lean headless dev box; desktop `agent-browser` is opt-in). */
export const DEFAULT_TEMPLATE = "universal";

/** Sentinel `boundSessionId` allowing multiple threads, child threads, and parallel worktrees on one InstaBox VM. */
export const SHARED_MULTI_SESSION = "*";

/** Default allowlist of VM-bound agent tools permitted to wake a paused InstaBox VM on demand. */
export const DEFAULT_VM_BOUND_TOOLS: readonly string[] = [
	"bash",
	"powershell",
	"read",
	"write",
	"edit",
	"grep",
	"find",
	"ls",
	"pi__tools__bash",
	"pi__tools__read",
	"pi__tools__write",
	"pi__tools__edit",
];

/** Authentication mode for InstaBox API calls. */
export const AuthMode = oneOf("cli", "api-key", "both");

/** Authentication mode (see `AuthMode`). */
export type AuthMode = Static<typeof AuthMode>;

/**
 * Public/owner-visible fleet controller configuration.
 * NEVER contains raw API keys or SSH bearer tokens.
 */
export const ControllerConfigView = obj({
	apiBaseUrl: str(),
	authMode: AuthMode,
	hasApiKey: bool(),
	cliAuthenticated: bool(),
	cliUser: str(),
	defaultTemplate: str(),
	defaultSnapshotId: str(),
	defaultAutoSuspendSeconds: int(),
	deletionArmed: bool(),
	deleteGracePeriodMs: int(),
	sshGatewayHost: str(),
	sshGatewayPort: int(),
	sshKnownHostsFile: str(),
	launcherCommand: arr(str()),
	launcherWorkspaceRoot: str(),
	vmBoundTools: arr(str()),
});

/** Fleet controller configuration view (see `ControllerConfigView`). */
export type ControllerConfigView = Static<typeof ControllerConfigView>;

/** Partial update arguments for configuring the fleet controller (owner-only). */
export const ControllerConfigPatch = obj({
	apiBaseUrl: opt(str({ min: 1, max: 512 })),
	authMode: opt(AuthMode),
	defaultTemplate: opt(str({ max: 200 })),
	defaultSnapshotId: opt(str({ max: 200 })),
	defaultAutoSuspendSeconds: opt(int({ min: 0, max: 86_400 })),
	deletionArmed: opt(bool()),
	deleteGracePeriodMs: opt(int({ min: 0, max: 30 * 86_400_000 })),
	sshGatewayHost: opt(str({ min: 1, max: 255 })),
	sshGatewayPort: opt(int({ min: 1, max: 65_535 })),
	sshKnownHostsFile: opt(str({ max: 4096 })),
	launcherCommand: opt(arr(str({ min: 1, max: 512 }), { max: 16 })),
	launcherWorkspaceRoot: opt(str({ max: 4096 })),
	vmBoundTools: opt(arr(str({ min: 1, max: 200 }), { max: 64 })),
});

/** Fleet controller config patch (see `ControllerConfigPatch`). */
export type ControllerConfigPatch = Static<typeof ControllerConfigPatch>;

/** Result of checking local `instabox` CLI sign-in status. */
export const CliAuthStatus = obj({
	authenticated: bool(),
	user: str(),
	detail: str(),
});

/** CLI auth status (see `CliAuthStatus`). */
export type CliAuthStatus = Static<typeof CliAuthStatus>;

/** One row from the durable deletion/lifecycle journal (survives Roam archive/delete). */
export const JournalRowView = obj({
	entryId: str(),
	thing: str(),
	cloudMachineId: str(),
	event: str(),
	detail: str(),
	generation: int(),
	createdAt: int(),
});

/** Deletion journal entry view (see `JournalRowView`). */
export type JournalRowView = Static<typeof JournalRowView>;

/**
 * Owner-only remote for configuring the InstaBox fleet controller, storing an optional server-only API key
 * in Pi's `Secrets` vault, and inspecting CLI auth or journal entries.
 */
export const InstaboxController = instaboxPlugin.remote("controller-api", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		config: ControllerConfigView,
	},
	methods: {
		configure: method(ControllerConfigPatch, ControllerConfigView),
		setApiKey: method(obj({ apiKey: str({ min: 1, max: 4096 }) }), bool()),
		clearApiKey: method(undefined, bool()),
		checkCliAuth: method(undefined, CliAuthStatus),
		journalForMachine: method(obj({ cloudMachineId: str({ min: 1, max: 200 }) }), arr(JournalRowView)),
	},
});

/**
 * Prepared transport descriptor handed to server connector or worker `MachineEnvs`.
 * NEVER carries raw API keys or SSH tokens in `host`, `user`, or argv!
 */
export const InstaboxTarget = obj({
	machine: InstaboxMachineId,
	cloudMachineId: str(),
	generation: int(),
	workspaceDir: str(),
	mode: oneOf("ssh-launcher", "local-loopback"),
	sshConfigFile: opt(str()),
	sshHostAlias: opt(str()),
	knownHostsFile: opt(str()),
	hostKeyAlias: opt(str()),
	launcherCommand: opt(arr(str())),
	launcherCwd: opt(str()),
	piEnvBinary: str(),
});

/** Prepared transport descriptor (see `InstaboxTarget`). */
export type InstaboxTarget = Static<typeof InstaboxTarget>;

/** Lease acquisition response returned to `worker.ts` `beforeTool` hook. */
export const WorkLeaseGrant = obj({
	leaseId: str(),
	generation: int(),
	cloudState: CloudState,
});

/** Lease grant (see `WorkLeaseGrant`). */
export type WorkLeaseGrant = Static<typeof WorkLeaseGrant>;

/**
 * Worker-to-server remote for an agent working on `machine` in `workspace`.
 * Admitted ONLY to session agents holding `work` on this `InstaboxMachineKind` thing.
 *
 * - `target()`: STRICTLY PASSIVE — rejects when paused/stopped/quarantined without waking the VM!
 * - `acquireWorkLease()`: AUTHORIZED WAKE — verifies allowlisted VM-bound tool + one-session-per-box binding,
 *   performs single-flight wake + readiness wait, and acquires an activity lease.
 * - `releaseWorkLease()`: releases the activity lease on tool completion/error.
 */
export const InstaboxTargets = instaboxPlugin.remote("targets", {
	version: 1,
	params: { workspace: WorkspaceId, machine: InstaboxMachineId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		target: method(undefined, InstaboxTarget),
		acquireWorkLease: method(
			obj({
				taskId: str({ min: 1, max: 200 }),
				toolName: str({ min: 1, max: 200 }),
			}),
			WorkLeaseGrant,
		),
		releaseWorkLease: method(obj({ taskId: str({ min: 1, max: 200 }) }), nul()),
	},
});
