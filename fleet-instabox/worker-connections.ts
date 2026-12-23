// Worker-side generation-aware pi-env connection cache for `fleet.instabox`.
// Mirrors `plugins/ssh/host-connections.ts`:
// - Looks up `InstaboxTarget` passively via `InstaboxTargets.target()` before every use (NEVER wakes paused VMs!).
// - Reuses a live `Connection` only while the server's `generation` and target parameters match.
// - Closes stale connections immediately when generation advances (e.g. after pause/reopen/rotate) or when closed.

import type { Context, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type {
	Connection,
	ConnectionFetch,
	connectionFetch,
	ExecutionEnv,
	openProcess,
	RemoteExecutionEnv,
	RemoteInfo,
} from "@earendil-works/pi-roam/v1/worker";
import type { MachineProcess, MachineProcessOptions } from "@earendil-works/pi-roam/v1/worker/environments";
import type { HarnessLocation } from "@earendil-works/pi-roam/v1/worker/harness";
import type { InstaboxMachineId } from "./contract.ts";
import type { InstaboxTarget } from "./own.ts";
import {
	type ConnectionCtor,
	filesOf,
	type InstaboxSshConnecting,
	openInstaboxConnection,
} from "./transport/launcher.ts";

/** Dependencies injected by the worker facet (keeps unit testing clean). */
export type WorkerConnecting = {
	readonly lookup: (machine: InstaboxMachineId, workspace: WorkspaceId, context: Context) => Promise<InstaboxTarget>;
	readonly Connection: ConnectionCtor;
	readonly RemoteExecutionEnv: typeof RemoteExecutionEnv;
	readonly openProcess: typeof openProcess;
	readonly connectionFetch: typeof connectionFetch;
	readonly sshConnecting?: InstaboxSshConnecting;
};

type Kept = {
	readonly target: InstaboxTarget;
	readonly connection: Connection;
	readonly http: ConnectionFetch;
};

/** Generation-aware worker connection cache for `fleet.instabox` machines. */
export class WorkerConnections {
	readonly #connecting: WorkerConnecting;
	readonly #kept = new Map<InstaboxMachineId, Kept>();
	#closed = false;

	constructor(connecting: WorkerConnecting) {
		this.#connecting = connecting;
	}

	/** Returns a `RemoteExecutionEnv` at `location.folder` on an ALREADY-RUNNING machine (passive lookup). */
	async env(
		machine: InstaboxMachineId,
		workspace: WorkspaceId,
		location: HarnessLocation,
		context: Context,
	): Promise<ExecutionEnv> {
		const { connection } = await this.#connected(machine, workspace, context);
		return new this.#connecting.RemoteExecutionEnv({
			connection,
			id: filesOf(machine),
			cwd: location.folder,
		});
	}

	/** Starts a raw piped process at `location.folder` on the machine. */
	async process(
		machine: InstaboxMachineId,
		workspace: WorkspaceId,
		location: HarnessLocation,
		options: MachineProcessOptions,
		context: Context,
	): Promise<MachineProcess> {
		const { connection } = await this.#connected(machine, workspace, context);
		return this.#connecting.openProcess(connection, { ...options, cwd: location.folder });
	}

	/** Sends an HTTP request from inside the machine via `pi-env http`. */
	async fetch(
		machine: InstaboxMachineId,
		workspace: WorkspaceId,
		input: string | URL | Request,
		init: RequestInit | undefined,
		context: Context,
	): Promise<Response> {
		const { http } = await this.#connected(machine, workspace, context);
		return http.fetch(input, init);
	}

	/** Returns daemon `hello` info for computing remote uploads directory. */
	async info(machine: InstaboxMachineId, workspace: WorkspaceId, context: Context): Promise<RemoteInfo> {
		const { connection } = await this.#connected(machine, workspace, context);
		return connection.info(context.abortSignal);
	}

	/** Explicitly invalidates and closes any cached connection for `machine`. */
	invalidate(machine: InstaboxMachineId): void {
		const kept = this.#kept.get(machine);
		if (kept === undefined) return;
		this.#kept.delete(machine);
		closeKept(kept);
	}

	/** Closes every cached connection (latched so in-flight lookups cannot leak new connections). */
	close(): void {
		this.#closed = true;
		for (const kept of this.#kept.values()) closeKept(kept);
		this.#kept.clear();
	}

	async #connected(machine: InstaboxMachineId, workspace: WorkspaceId, context: Context): Promise<Kept> {
		let target: InstaboxTarget;
		try {
			target = await this.#connecting.lookup(machine, workspace, context);
		} catch (error) {
			// Passive lookup failed (e.g., machine paused/stopped/quarantined): evict any stale cached connection!
			this.invalidate(machine);
			throw error;
		}
		if (this.#closed) throw new Error("fleet.instabox: worker connections closed");
		return this.#connectionFor(machine, target);
	}

	#connectionFor(machine: InstaboxMachineId, target: InstaboxTarget): Kept {
		const kept = this.#kept.get(machine);
		if (kept !== undefined && sameTarget(kept.target, target)) return kept;
		if (kept !== undefined) closeKept(kept);
		const connection = openInstaboxConnection(
			target,
			this.#connecting.Connection,
			undefined,
			this.#connecting.sshConnecting,
		);
		const next: Kept = {
			target,
			connection,
			http: this.#connecting.connectionFetch(connection),
		};
		this.#kept.set(machine, next);
		return next;
	}
}

function closeKept({ connection, http }: Kept): void {
	http.close();
	void connection.close().catch(() => {});
}

function sameTarget(a: InstaboxTarget, b: InstaboxTarget): boolean {
	return (
		a.machine === b.machine &&
		a.cloudMachineId === b.cloudMachineId &&
		a.generation === b.generation &&
		a.mode === b.mode &&
		a.sshConfigFile === b.sshConfigFile &&
		a.sshHostAlias === b.sshHostAlias &&
		a.knownHostsFile === b.knownHostsFile &&
		a.hostKeyAlias === b.hostKeyAlias &&
		a.launcherCwd === b.launcherCwd &&
		a.piEnvBinary === b.piEnvBinary &&
		sameCommand(a.launcherCommand, b.launcherCommand)
	);
}

function sameCommand(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
	if (a === b) return true;
	if (a === undefined || b === undefined || a.length !== b.length) return false;
	return a.every((part, i) => part === b[i]);
}
