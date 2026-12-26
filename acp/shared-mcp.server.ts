// Independent ACP launches, NOT Pi MCP calls. Only use after a private local owner explicitly requests
// discovery/review. Caller checks live device/session policy, binds approval to owner/provider/session,
// re-resolves before new/load/resume, and tears down the client on revocation. No discovery on restore.
import { createHash } from "node:crypto";
import fs from "node:fs";
import { homedir } from "node:os";
import { dirname, join, normalize } from "node:path";
import { validateMcpServerConfig } from "@earendil-works/pi-roam/v1/server";
import type { ProposalMcpServerConfig } from "./proposal-mcp.server.ts";

interface Gate {
	trustedLocal: boolean;
	enabled: boolean;
	/** Separate permission for reading machine definitions; never consult project files. */
	machineFile?: boolean;
}
export interface SharedMcpAccess extends Gate {
	names: readonly string[];
}
interface Target {
	name: string;
	command: string;
	args: string[];
}
export interface SharedMcpReview {
	digest: string;
	servers: Target[];
}

const launcher = "/usr/bin/env";
const executor = "executor";
function deny(): never {
	throw new Error("Shared MCP unavailable or changed. Check permissions and review again.");
}
function homeFor(gate: Gate) {
	if (gate.enabled !== true || gate.trustedLocal !== true || process.platform !== "linux") deny();
	const home = homedir();
	if (!/^\/[a-zA-Z0-9_./-]+$/.test(home) || home === "/" || fs.realpathSync(home) !== home) deny();
	return home;
}

// No writable/symlink ancestors. Only Executor may be installed by the local owner.
function identity(path: string, local = false) {
	const file = fs.lstatSync(path, { bigint: true });
	if (!file.isFile() || !(file.mode & 0o111n) || file.mode & 0o6022n) deny();
	// Group-writable owner subdirectories are common under a 0700 HOME. Require the
	// sealed ancestor itself and the executable to be safe, and reject foreign owners throughout.
	const home = homedir();
	const sealed = local && path.startsWith(`${home}/`) && (fs.lstatSync(home, { bigint: true }).mode & 0o077n) === 0n;
	for (let part = path; ; part = dirname(part)) {
		const stat = part === path ? file : fs.lstatSync(part, { bigint: true });
		if (part !== path && !stat.isDirectory()) deny();
		if (
			(stat.mode & 0o022n && !(sealed && part.startsWith(`${home}/`))) ||
			(stat.uid !== 0n && (!local || Number(stat.uid) !== process.getuid?.()))
		)
			deny();
		if (part === "/") break;
	}
	return [file.dev, file.ino, file.size, file.ctimeNs].join(":");
}

function record(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

function machine(home: string): Record<string, unknown> {
	const path = join(home, ".config/pi/mcp.json");
	if (fs.realpathSync(path) !== path) deny();
	const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
	try {
		const stat = fs.fstatSync(fd);
		const max = 256 * 1024;
		if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.mode & 0o022 || stat.size > max) deny();
		const data = Buffer.alloc(stat.size + 1);
		if (fs.readSync(fd, data) !== stat.size) deny();
		const root: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(0, stat.size)));
		if (!record(root) || !record(root.mcpServers) || Object.keys(root).length !== 1) deny();
		if (Object.keys(root.mcpServers).length > 128) deny();
		return root.mcpServers;
	} finally {
		fs.closeSync(fd);
	}
}

// Mirror the trusted harness's XDG roots, but refuse values unsafe to put in an ACP launch.
function executorRoots(home: string) {
	const roots = [`HOME=${home}`];
	for (const key of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME"]) {
		const path = process.env[key];
		if (!path?.startsWith("/")) continue;
		if (!/^\/[a-zA-Z0-9_./-]+$/.test(path) || normalize(path) !== path) deny();
		roots.push(`${key}=${path}`);
	}
	return roots;
}

function target(home: string, entries: Record<string, unknown>, name: string): Target {
	if (name === executor) {
		executorRoots(home);
		const command = fs.realpathSync(join(home, ".local/bin/executor"));
		if (!/^\/[a-zA-Z0-9_./-]+\/executor$/.test(command)) deny();
		return { name, command, args: ["mcp"] };
	}
	if (!/^[a-z][a-z0-9-]{0,29}$/.test(name) || name.startsWith("roam-") || !Object.hasOwn(entries, name)) deny();
	const raw = entries[name];
	if (!record(raw) || Object.keys(raw).some((k) => !["command", "args", "type", "enabled"].includes(k))) deny();
	if ((raw.type !== undefined && raw.type !== "stdio") || (raw.enabled !== undefined && raw.enabled !== true)) deny();
	const parsed = validateMcpServerConfig(name, raw);
	if (parsed.kind !== "stdio") deny();
	const { command, args = [] } = parsed.config;
	if (!/^\/usr\/(?:local\/)?bin\/(?:mcp-[a-z0-9-]+|[a-z0-9-]+-mcp)$/.test(command)) deny();
	if (args.length && (args.length !== 1 || args[0] !== "--stdio")) deny();
	return { name, command, args: [...args] };
}

/** Owner picker only. Executor uses the signed-in host account; warn separately before approving. */
export function listSharedMcpNames(access: Gate): string[] {
	try {
		const home = homeFor(access);
		identity(launcher);
		let entries: Record<string, unknown> = {};
		if (access.machineFile === true) {
			try {
				entries = machine(home);
			} catch {
				/* Unavailable machine file does not disable the independent built-in. */
			}
		}
		return [executor, ...Object.keys(entries).filter((n) => n !== executor)].filter((name) => {
			try {
				identity(target(home, entries, name).command, name === executor);
				return true;
			} catch {
				return false;
			}
		});
	} catch {
		return [];
	}
}

function snapshot(access: SharedMcpAccess) {
	try {
		const home = homeFor(access);
		const names = access.names;
		if (
			!Array.isArray(names) ||
			!names.length ||
			names.length > 8 ||
			new Set(names).size !== names.length ||
			names.some((n) => typeof n !== "string")
		)
			deny();
		const entries = names.some((n) => n !== executor) && access.machineFile === true ? machine(home) : {};
		const servers = names.map((name) => target(home, entries, name));
		const ids = [identity(launcher), ...servers.map((s) => identity(s.command, s.name === executor))];
		const configs: ProposalMcpServerConfig[] = servers.map(({ name, command, args }) => {
			const env = name === executor ? executorRoots(home) : [];
			return {
				name,
				command: launcher,
				args: ["-i", "-C", "/", "PATH=/usr/bin:/bin", ...env, command, ...args],
				env: [],
			};
		});
		const digest = createHash("sha256")
			.update(JSON.stringify([ids, configs]))
			.digest("hex");
		return { review: { servers, digest }, configs };
	} catch {
		return deny();
	}
}

/** Review only the chosen literal targets. Digest is a change detector, never authorization. */
export function reviewSharedMcp(access: SharedMcpAccess): SharedMcpReview {
	return snapshot(access).review;
}

/** Re-read the approved subset immediately before passing it to a trusted local ACP client. */
export function resolveSharedMcp(access: SharedMcpAccess, approvedDigest: string): ProposalMcpServerConfig[] {
	const { review, configs } = snapshot(access);
	if (review.digest !== approvedDigest) deny();
	return configs;
}
