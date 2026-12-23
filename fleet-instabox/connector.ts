// Server-side `MachineHosts` connector for `fleet.instabox`.
// STRICTLY PASSIVE: NEVER auto-wakes a paused/stopped/quarantined InstaBox VM!
// Mirrors `plugins/ssh/connector.ts` (`RemoteExecutionEnv`, placed home, `remoteUploadsDir`, `connectionFetch`, `keptTerminals`).

import type { Context, FolderPath, Reference } from "@earendil-works/pi-roam/v1";
import {
	Connection,
	connectionFetch,
	piEnvDaemons,
	placedFolder,
	RemoteExecutionEnv,
	remoteUploadsDir,
	sshConnection,
} from "@earendil-works/pi-roam/v1/server";
import {
	keptTerminals,
	type MachineConnection,
	type MachineConnector,
} from "@earendil-works/pi-roam/v1/server/environments";
import { type InstaboxAccess, problemOf } from "./access.ts";
import { type InstaboxMachineId, InstaboxMachineKind } from "./contract.ts";
import { filesOf, openInstaboxConnection } from "./transport/launcher.ts";

/** Root directory for server-side remote execution environments. */
const ROOT = "/";

/** Returns the `MachineHosts` connector for `fleet.instabox.machine`. */
export function instaboxConnector(access: Reference<typeof InstaboxAccess>): MachineConnector {
	return {
		kind: InstaboxMachineKind.name,
		connect: (machine, context) => connectInstabox(access, machine as InstaboxMachineId, context),
	};
}

async function connectInstabox(
	access: Reference<typeof InstaboxAccess>,
	machine: InstaboxMachineId,
	context: Context,
): Promise<MachineConnection> {
	// STRICTLY PASSIVE: rejects cleanly if suspended/stopped/quarantined without waking!
	const target = await access.preparePassive({ machine }, context);
	let connection: Connection | undefined;
	let home: FolderPath;
	let uploads: string;
	let env: RemoteExecutionEnv;
	let platform: "posix" | "windows" = "posix";

	try {
		connection = openInstaboxConnection(target, Connection, undefined, { sshConnection, piEnvDaemons });
		const info = await connection.info(context.abortSignal);
		uploads = remoteUploadsDir(info);
		platform = info.os === "windows" ? "windows" : "posix";
		env = new RemoteExecutionEnv({
			connection,
			id: filesOf(machine),
			cwd: target.mode === "local-loopback" ? target.workspaceDir : ROOT,
		});
		const placed = await placedFolder(env, info.home, context);
		if (!placed.ok) throw placed.error;
		home = placed.value;
	} catch (error) {
		await connection?.close().catch(() => {});
		await access.reportProblem({ machine, problem: problemOf(error) }, context).catch(() => {});
		throw error;
	}

	await access.reportProblem({ machine, problem: null }, context).catch(() => {});
	const terminals = keptTerminals(connection);
	const http = connectionFetch(connection);
	const activeConnection = connection;

	return {
		host: {
			env,
			hidden: [],
			platform,
			home,
			uploads,
			terminals,
			fetch: http.fetch,
		},
		close: () => {
			http.close();
			void activeConnection.close().catch(() => {});
		},
	};
}
