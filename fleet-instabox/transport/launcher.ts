// Owner-controlled SSH launcher transport for `fleet.instabox`:
// - Writes a restricted `0600` temporary SSH config file holding the short-lived gateway token (`User <token>`)
//   so SSH bearer tokens NEVER appear in `SshAddress`, display names, SQLite, or `ssh -l` command argv!
// - Populates a per-machine `0600` `known_hosts` file from `hostTrust` (`type`, `publicKey`, `principals`) returned by
//   `GET /v1/machines/{id}/connection-info` and strictly enforces `StrictHostKeyChecking yes` (NEVER `no`!).
// - Launches `pi-env serve --token <hex>` noninteractively without PTY (`ssh -T -F <configFile> -- <alias> ...`)
//   via `@earendil-works/pi-env`'s `Connection({ command })`.
// - Scrubs API keys, Bearer tokens, and SSH bearer tokens from stderr/error diagnostics before storage.

import { randomBytes } from "node:crypto";
import { access, chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Connection, PiEnvDaemons, RemotePlatform, sshConnection } from "@earendil-works/pi-roam/v1/worker";
import type { InstaboxHostTrust } from "../client.ts";
import type { InstaboxMachineId } from "../contract.ts";
import type { InstaboxTarget } from "../own.ts";

/** Constructor type for pi-env `Connection` (injected by server or worker facet). */
export type ConnectionCtor = typeof Connection;

/** Official pi-env SSH connection factory + daemon bundle (auto-deploys `pi-env` over SSH on first connect). */
export type InstaboxSshConnecting = {
	readonly sshConnection: typeof sshConnection;
	readonly piEnvDaemons: () => PiEnvDaemons;
};

/** Remote path where the `pi-env` daemon lives on an InstaBox Linux VM. */
export const REMOTE_PI_ENV_PATH = "~/.local/share/pi/tools/pi-env";

/** Input for writing a restricted `0600` SSH config file server-side. */
export type WriteSshConfigOptions = {
	readonly runtimeDir: string;
	readonly machine: InstaboxMachineId;
	readonly host: string;
	readonly port: number;
	readonly sshToken: string;
	readonly knownHostsFile: string;
	readonly hostKeyAlias: string;
};

/** Result of writing the temporary `0600` SSH config file. */
export type WrittenSshConfig = {
	readonly configFile: string;
	readonly alias: string;
};

/** Returns true if `value` contains any ASCII control character (`0x00-0x1f` or `0x7f`). */
function hasControlChar(value: string): boolean {
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		if (code < 0x20 || code === 0x7f) return true;
	}
	return false;
}

/** Validates that a value contains no control characters, whitespace, or quotes for safe ssh_config lines. */
function assertSafeSshToken(value: string, label: string): void {
	if (value.length === 0 || hasControlChar(value) || /[\s"']/u.test(value)) {
		throw new Error(`fleet.instabox: invalid ${label} for SSH launcher config`);
	}
}

/** Quotes a path safely for an OpenSSH config directive (no control chars or quotes). */
function quoteSshPath(path: string, label: string): string {
	if (path.length === 0 || hasControlChar(path) || path.includes('"')) {
		throw new Error(`fleet.instabox: invalid ${label} path for SSH launcher config`);
	}
	return `"${path}"`;
}

/**
 * Scrubs InstaBox API keys, OAuth Bearer tokens, SSH bearer token usernames, and explicit secret strings
 * from error messages or SSH stderr before storing into `quarantineReason` or `problem`.
 */
export function scrubSecrets(text: string, extraTokens: readonly string[] = []): string {
	let out = text;
	for (const token of extraTokens) {
		if (token && token.length >= 6) {
			out = out.split(token).join("[REDACTED]");
		}
	}
	return out
		.replace(/ibk_[A-Za-z0-9_.-]+/g, "ibk_***")
		.replace(/ibssh_[A-Za-z0-9_.-]+/g, "ibssh_***")
		.replace(/Bearer\s+\S+/gi, "Bearer ***")
		.replace(/X-API-Key\s*[:=]\s*\S+/gi, "X-API-Key: ***")
		.replace(/(\bUser\s+)\S+/g, "$1[REDACTED]")
		.replace(/([A-Za-z0-9_.-]{16,})@([A-Za-z0-9.-]+)/g, "[REDACTED]@$2");
}

/**
 * Populates a per-machine `0600` `known_hosts` file from InstaBox `hostTrust` (`GET /v1/machines/{id}/connection-info`).
 * Supports both CA (`@cert-authority`) and pinned host-key entries. Fails closed if `hostTrust` is missing or invalid
 * and no pre-existing configured `knownHostsFile` exists.
 */
export async function resolveHostTrustKnownHosts(options: {
	readonly runtimeDir: string;
	readonly machine: InstaboxMachineId;
	readonly hostKeyAlias: string;
	readonly host: string;
	readonly port?: number;
	readonly hostTrust?: InstaboxHostTrust;
	readonly configuredKnownHostsFile?: string;
}): Promise<{
	readonly knownHostsFile: string;
	readonly tempKnownHostsFile?: string;
	readonly hostKeyAlias: string;
}> {
	if (options.hostTrust !== undefined && options.hostTrust.publicKey.trim().length > 0) {
		const pubKey = options.hostTrust.publicKey.trim();
		if (
			hasControlChar(pubKey) ||
			!/^(ssh-[a-z0-9-]+|ecdsa-sha2-[a-z0-9-]+|sk-[a-z0-9@.-]+)\s+[A-Za-z0-9+/=]+/u.test(pubKey)
		) {
			throw new Error("fleet.instabox: invalid hostTrust publicKey from connection-info");
		}
		assertSafeSshToken(options.hostKeyAlias, "hostKeyAlias");

		const dir = join(options.runtimeDir, "known-hosts");
		await mkdir(dir, { recursive: true, mode: 0o700 });
		await chmod(dir, 0o700);

		const safeMachine = options.machine.replace(/[^a-zA-Z0-9_-]/g, "");
		const nonce = randomBytes(6).toString("hex");
		const filePath = join(dir, `${safeMachine}-${nonce}.known_hosts`);

		const trustType = options.hostTrust.type.toLowerCase();
		const isCa = trustType.includes("ca") || trustType.includes("cert");
		const safePrincipals = options.hostTrust.principals.filter(
			(principal) => principal.length > 0 && !hasControlChar(principal) && !/\s/u.test(principal),
		);
		// OpenSSH matches host-certificate principals against `HostKeyAlias` when set.
		// For CA trust (`@cert-authority`), use a listed principal (or gateway host) so strict cert verification succeeds;
		// for raw pinned keys, keep the per-machine `HostKeyAlias`.
		const effectiveHostKeyAlias = isCa
			? (safePrincipals.find((principal) => principal === options.host) ?? safePrincipals[0] ?? options.host)
			: options.hostKeyAlias;
		assertSafeSshToken(effectiveHostKeyAlias, "effectiveHostKeyAlias");

		const patterns = new Set<string>([effectiveHostKeyAlias]);
		if (!isCa) patterns.add(options.hostKeyAlias);
		if (options.host && !hasControlChar(options.host) && !/\s/u.test(options.host)) {
			patterns.add(options.host);
			if (options.port !== undefined && options.port !== 22) {
				patterns.add(`[${options.host}]:${options.port}`);
			}
		}
		for (const principal of safePrincipals) {
			patterns.add(principal);
		}
		const patternList = [...patterns].join(",");
		const line = isCa ? `@cert-authority ${patternList} ${pubKey}\n` : `${patternList} ${pubKey}\n`;

		await writeFile(filePath, line, { encoding: "utf8", mode: 0o600 });
		await chmod(filePath, 0o600);
		return { knownHostsFile: filePath, tempKnownHostsFile: filePath, hostKeyAlias: effectiveHostKeyAlias };
	}

	// Fallback: allow an explicit pre-configured known_hosts file ONLY if it actually exists on disk.
	if (options.configuredKnownHostsFile && options.configuredKnownHostsFile.trim().length > 0) {
		try {
			await access(options.configuredKnownHostsFile);
			return { knownHostsFile: options.configuredKnownHostsFile, hostKeyAlias: options.hostKeyAlias };
		} catch {
			throw new Error(
				`fleet.instabox: cannot establish SSH host trust (connection-info returned no hostTrust and configured sshKnownHostsFile does not exist: ${options.configuredKnownHostsFile})`,
			);
		}
	}

	throw new Error(
		"fleet.instabox: cannot establish SSH host trust (connection-info returned no hostTrust and no sshKnownHostsFile is configured; refusing insecure SSH connection)",
	);
}

/**
 * Writes a restricted `0600` temporary OpenSSH config file containing the short-lived gateway token.
 * Because `User <token>` lives inside this private `0600` file, the token is NEVER exposed in `ps`/argv.
 */
export async function writeRestrictedSshConfig(options: WriteSshConfigOptions): Promise<WrittenSshConfig> {
	assertSafeSshToken(options.host, "SSH gateway host");
	assertSafeSshToken(options.sshToken, "SSH bearer token");
	assertSafeSshToken(options.hostKeyAlias, "hostKeyAlias");

	const dir = join(options.runtimeDir, "ssh-configs");
	await mkdir(dir, { recursive: true, mode: 0o700 });
	await chmod(dir, 0o700);

	const nonce = randomBytes(8).toString("hex");
	const alias = `instabox-${options.machine.replace(/[^a-zA-Z0-9_-]/g, "")}`;
	const configFile = join(dir, `${alias}-${nonce}.conf`);

	const lines = [
		`Host ${alias}`,
		`  HostName ${options.host}`,
		`  Port ${options.port}`,
		`  User ${options.sshToken}`,
		"  BatchMode yes",
		"  RequestTTY no",
		"  ClearAllForwardings yes",
		"  ForwardAgent no",
		"  ForwardX11 no",
		"  PermitLocalCommand no",
		"  ControlMaster no",
		"  ControlPath none",
		"  IdentitiesOnly yes",
		"  PreferredAuthentications keyboard-interactive,password,none,publickey",
		"  StrictHostKeyChecking yes",
		`  UserKnownHostsFile ${quoteSshPath(options.knownHostsFile, "knownHostsFile")}`,
		"  GlobalKnownHostsFile /dev/null",
		"  CheckHostIP no",
		"  UpdateHostKeys no",
		`  HostKeyAlias ${options.hostKeyAlias}`,
		"  ServerAliveInterval 15",
		"  ServerAliveCountMax 3",
		"",
	];

	await writeFile(configFile, lines.join("\n"), { encoding: "utf8", mode: 0o600 });
	await chmod(configFile, 0o600);
	return { configFile, alias };
}

/** Removes a temporary SSH config or known_hosts file when a connection rotates or machine pauses. */
export async function removeRestrictedSshConfig(configFile: string | undefined): Promise<void> {
	if (!configFile) return;
	await rm(configFile, { force: true }).catch(() => {});
}

/**
 * Builds the noninteractive command prefix for `@earendil-works/pi-env`'s `Connection({ command })`.
 * Note: `Connection` appends `["serve", "--token", "<hex>"]` to the returned argv automatically!
 */
export function buildLauncherCommand(target: InstaboxTarget): readonly string[] {
	if (target.mode === "local-loopback") {
		const cmd = target.launcherCommand;
		if (cmd === undefined || cmd.length === 0) {
			throw new Error("fleet.instabox: local-loopback target requires launcherCommand");
		}
		return [
			...cmd,
			"--machine",
			target.cloudMachineId,
			"--workspace",
			target.launcherCwd ?? target.workspaceDir,
			"--pi-env",
			target.piEnvBinary,
			"--",
		];
	}

	if (!target.sshConfigFile || !target.sshHostAlias) {
		throw new Error("fleet.instabox: ssh-launcher target missing sshConfigFile or sshHostAlias");
	}

	// Never passes `-l <token>` or `-o StrictHostKeyChecking=no` in argv!
	// All authentication and strict host-key verification come from the `0600` config file.
	return ["ssh", "-T", "-F", target.sshConfigFile, "--", target.sshHostAlias, REMOTE_PI_ENV_PATH];
}

function daemonOf(remote: RemotePlatform, daemons: PiEnvDaemons): string {
	const daemon = daemons.for(remote);
	if (daemon === undefined) {
		throw new Error(`fleet.instabox: no pi-env daemon for ${remote.platform}-${remote.arch} here`);
	}
	return daemon;
}

/** Opens a `@earendil-works/pi-env` `Connection` using the owner-controlled launcher command (auto-deploying `pi-env` over SSH). */
export function openInstaboxConnection(
	target: InstaboxTarget,
	ConnectionClass: ConnectionCtor,
	onLog?: (text: string) => void,
	sshConnecting?: InstaboxSshConnecting,
): Connection {
	if (
		target.mode === "ssh-launcher" &&
		sshConnecting !== undefined &&
		target.sshConfigFile &&
		target.sshHostAlias &&
		target.knownHostsFile &&
		target.hostKeyAlias
	) {
		return sshConnecting.sshConnection({
			host: target.sshHostAlias,
			configFile: target.sshConfigFile,
			knownHostsFile: target.knownHostsFile,
			hostKeyAlias: target.hostKeyAlias,
			binary: (remote) => daemonOf(remote, sshConnecting.piEnvDaemons()),
			...(onLog !== undefined ? { onLog: (text) => onLog(scrubSecrets(text)) } : {}),
		}).connection;
	}
	const command = buildLauncherCommand(target);
	return new ConnectionClass({
		command,
		...(onLog !== undefined ? { onLog: (text) => onLog(scrubSecrets(text)) } : {}),
	});
}

/** File namespace identifier for an InstaBox machine's `RemoteExecutionEnv`. */
export function filesOf(machine: InstaboxMachineId): string {
	return `fleet.instabox:${machine}`;
}
