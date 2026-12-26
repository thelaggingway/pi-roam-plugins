// Harness specifications, minimal allowlisted environment builders, isolated profile directory helpers,
// and Antigravity identity detection (for strict single-owner TOS enforcement).

import { chmodSync, existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { AcpHarness } from "../contract.ts";

/** Exact stdout prefix emitted by `agy acp --login` when printing the headless OAuth URL. */
export const AGY_LOGIN_URL_PREFIX = "Open the following link to authenticate the ACP server: ";

/** Default SSL CA bundle fallback on Debian/Ubuntu Linux. */
const DEFAULT_SSL_CERT_FILE = "/etc/ssl/certs/ca-certificates.crt";

/** Minimal allowlist of host environment variables passed through to ACP subprocesses. */
const BASE_ENV_ALLOWLIST = [
	"PATH",
	"LANG",
	"LC_ALL",
	"LC_CTYPE",
	"TERM",
	"TZ",
	"TMPDIR",
	"NODE_EXTRA_CA_CERTS",
] as const;

export type HarnessCommandSpec = {
	readonly command: string;
	readonly args: readonly string[];
	readonly env: Record<string, string>;
};

export type HarnessLoginSpec = {
	readonly command: string;
	readonly args: readonly string[];
	readonly env: Record<string, string>;
	readonly urlPrefix?: string;
};

/** Default binary name for each built-in harness. */
export function defaultBinaryForHarness(harness: AcpHarness): string {
	switch (harness) {
		case "antigravity":
			return "agy";
		case "mistral-vibe":
			return "vibe-acp";
		case "custom":
			return "";
	}
}

/**
 * Returns true if the given binary path points to Google Antigravity (`agy` / `antigravity`).
 * Used to enforce the single-owner TOS rule even on `custom` providers.
 */
export function isAntigravityBinary(binaryPath: string): boolean {
	const trimmed = binaryPath.trim();
	if (trimmed === "") return false;
	const base = path.basename(trimmed).toLowerCase();
	if (base === "agy" || base === "agy.exe" || base === "antigravity" || base === "antigravity.exe") {
		return true;
	}
	try {
		if (existsSync(trimmed)) {
			const realBase = path.basename(realpathSync(trimmed)).toLowerCase();
			if (realBase === "agy" || realBase === "agy.exe" || realBase.startsWith("antigravity")) {
				return true;
			}
		}
	} catch {
		// Ignore realpath failures for non-existent paths.
	}
	return false;
}

/**
 * Returns true if the ACP `initialize` `agentInfo` identifies Google Antigravity.
 * Used to enforce the single-owner TOS rule on `custom` providers after handshake as well.
 */
export function isAntigravityAgentInfo(
	agentInfo: { readonly name?: string; readonly title?: string } | undefined,
): boolean {
	if (!agentInfo) return false;
	const combined = `${agentInfo.name ?? ""} ${agentInfo.title ?? ""}`.toLowerCase();
	return combined.includes("antigravity") || /\bagy\b/.test(combined);
}

/**
 * Canonicalizes a profile directory path, resolving symlinks along the deepest existing ancestor
 * so symlinked or relative aliases cannot bypass overlap detection.
 */
export function canonicalizeProfileDir(rawDir: string): string {
	const resolved = path.resolve(rawDir);
	const parts: string[] = [];
	let current = resolved;
	while (!existsSync(current)) {
		const parent = path.dirname(current);
		if (parent === current) break;
		parts.unshift(path.basename(current));
		current = parent;
	}
	let base = current;
	try {
		if (existsSync(current)) {
			base = realpathSync(current);
		}
	} catch {
		base = current;
	}
	return parts.length > 0 ? path.join(base, ...parts) : base;
}

/**
 * Returns true when two canonical profile directories are equal or one is nested inside the other.
 */
export function profileDirsOverlap(aCanonical: string, bCanonical: string): boolean {
	if (aCanonical === bCanonical) return true;
	const sep = path.sep;
	const aPrefix = aCanonical.endsWith(sep) ? aCanonical : `${aCanonical}${sep}`;
	const bPrefix = bCanonical.endsWith(sep) ? bCanonical : `${bCanonical}${sep}`;
	return bCanonical.startsWith(aPrefix) || aCanonical.startsWith(bPrefix);
}

/**
 * Ensures an isolated profile directory exists safely:
 * - Refuses dangerous system/home roots (`/`, `$HOME`, `/tmp`, `/etc`, `/var`).
 * - Creates missing directories with `0700` and applies `chmod 0700` ONLY when created by this call.
 * - Never blindly `chmod`s pre-existing user directories.
 */
export function ensureIsolatedProfileDir(profileDir: string): string {
	const resolved = path.resolve(profileDir);
	const canonicalBefore = canonicalizeProfileDir(resolved);
	const forbiddenRoots = new Set<string>(["/", "/tmp", "/etc", "/var", canonicalizeProfileDir(homedir())]);
	if (forbiddenRoots.has(canonicalBefore)) {
		throw new Error(`Refusing to use system or home root as ACP profileDir: ${canonicalBefore}`);
	}

	if (existsSync(resolved)) {
		if (!statSync(resolved).isDirectory()) {
			throw new Error(`ACP profileDir exists and is not a directory: ${resolved}`);
		}
		return canonicalizeProfileDir(resolved);
	}

	mkdirSync(resolved, { recursive: true, mode: 0o700 });
	chmodSync(resolved, 0o700);
	return canonicalizeProfileDir(resolved);
}

/** Builds a minimal allowlisted environment for a harness subprocess. */
export function buildHarnessEnv(options: {
	readonly harness: AcpHarness;
	readonly profileDir: string;
	readonly apiKey?: string | undefined;
	readonly trustedLocal?: boolean;
}): Record<string, string> {
	const env: Record<string, string> = {};
	for (const key of BASE_ENV_ALLOWLIST) {
		const value = process.env[key];
		if (value !== undefined && value !== "") {
			env[key] = value;
		}
	}
	if (!env.PATH) {
		env.PATH = "/usr/local/bin:/usr/bin:/bin";
	}
	const hostLocalBin = path.join(homedir(), ".local", "bin");
	if (existsSync(hostLocalBin) && !env.PATH.split(path.delimiter).includes(hostLocalBin)) {
		env.PATH = `${hostLocalBin}${path.delimiter}${env.PATH}`;
	}
	// Host mise shims cannot resolve global tools under the isolated HOME/XDG dirs.
	// Keep PATH precedence and use only host-selected global installs, never host config.
	const mise = path.join(homedir(), ".local", "share", "mise");
	const entries = env.PATH.split(path.delimiter);
	const shim = entries.indexOf(path.join(mise, "shims"));
	if (shim !== -1) {
		const bins: string[] = [];
		for (const tool of ["node", "gh"]) {
			for (const subdir of ["bin", ".mise-bins"]) {
				const bin = path.join(mise, "installs", tool, "global", subdir);
				if (existsSync(path.join(bin, tool))) {
					bins.push(bin);
					break;
				}
			}
		}
		entries.splice(shim, 0, ...bins);
		env.PATH = entries.join(path.delimiter);
	}
	// An isolated harness never inherits the host Executor profile or selects a file credential store.
	env.EXECUTOR_NO_UPDATE_CHECK = "1";
	const sslCertFile = process.env.SSL_CERT_FILE;
	if (sslCertFile && existsSync(sslCertFile)) {
		env.SSL_CERT_FILE = sslCertFile;
	} else if (existsSync(DEFAULT_SSL_CERT_FILE)) {
		env.SSL_CERT_FILE = DEFAULT_SSL_CERT_FILE;
	}

	const profile = path.resolve(options.profileDir);
	if (options.trustedLocal) {
		if (options.harness === "custom") throw new Error("Custom ACP binaries cannot use local tools.");
		// Keep the allowlist. Change only local CLI lookup roots; never spread service credentials.
		env.HOME = homedir();
		for (const key of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME"]) {
			const value = process.env[key];
			if (value && path.isAbsolute(value)) env[key] = value;
		}
		env.PATH = env.PATH.split(path.delimiter)
			.filter((dir) => path.isAbsolute(dir))
			.join(path.delimiter);
	} else {
		env.HOME = profile;
		env.XDG_CONFIG_HOME = path.join(profile, ".config");
		env.XDG_DATA_HOME = path.join(profile, ".local", "share");
		env.XDG_CACHE_HOME = path.join(profile, ".cache");
	}

	if (options.harness === "antigravity") {
		env.GEMINI_HOME = profile;
		env.SSH_CONNECTION = process.env.SSH_CONNECTION || "127.0.0.1 0 127.0.0.1 0";
		env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = "1";
		env.AGY_ACP_FORCE_FILE_STORAGE = "1";
		env.AGY_CLI_DISABLE_AUTO_UPDATE = "true";
	} else if (options.harness === "mistral-vibe") {
		env.VIBE_HOME = profile;
		env.VIBE_TOKEN_STORE = "file";
		env.VIBE_TEST_DISABLE_KEYRING = "1";
		if (options.apiKey && options.apiKey.length > 0) {
			env.MISTRAL_API_KEY = options.apiKey;
		}
	} else if (options.apiKey && options.apiKey.length > 0) {
		// Custom harness: provide MISTRAL_API_KEY / ACP_API_KEY only if explicitly stored in Secrets.
		env.ACP_API_KEY = options.apiKey;
	}

	return env;
}

/** Builds the command, args, and isolated env for launching an ACP server subprocess. */
export function buildAcpSpawnSpec(options: {
	readonly harness: AcpHarness;
	readonly binaryPath: string;
	readonly profileDir: string;
	readonly apiKey?: string | undefined;
	readonly trustedLocal?: boolean;
}): HarnessCommandSpec {
	const command = options.binaryPath.trim() || defaultBinaryForHarness(options.harness);
	const env = buildHarnessEnv(options);
	if (options.harness === "antigravity") {
		// Login and isolated turns use <profile>/.gemini. agy treats --gemini-dir as
		// that directory itself, not its parent. Keep provider identity fixed when HOME changes.
		return {
			command,
			args: options.trustedLocal
				? ["acp", "--gemini-dir", path.join(env.GEMINI_HOME!, ".gemini"), "--app-data-dir", "antigravity-cli"]
				: ["acp"],
			env,
		};
	}
	return { command, args: [], env };
}

/** Builds the headless login/setup command for a harness. */
export function buildLoginSpec(options: {
	readonly harness: AcpHarness;
	readonly binaryPath: string;
	readonly profileDir: string;
}): HarnessLoginSpec | null {
	const command = options.binaryPath.trim() || defaultBinaryForHarness(options.harness);
	const env = buildHarnessEnv({ harness: options.harness, profileDir: options.profileDir });
	if (options.harness === "antigravity") {
		return {
			command,
			args: ["acp", "--login"],
			env,
			urlPrefix: AGY_LOGIN_URL_PREFIX,
		};
	}
	if (options.harness === "mistral-vibe") {
		return {
			command,
			args: ["--setup"],
			env,
		};
	}
	return null;
}

/** Extracts an auth URL and optional device/user code from a headless login output line. */
export function parseLoginOutputLine(line: string, urlPrefix?: string): { loginUrl?: string; userCode?: string } {
	const result: { loginUrl?: string; userCode?: string } = {};
	const trimmed = line.trim();
	if (urlPrefix && trimmed.startsWith(urlPrefix)) {
		const url = trimmed.slice(urlPrefix.length).trim();
		if (url.length > 0) result.loginUrl = url;
	} else {
		const urlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/);
		if (urlMatch) result.loginUrl = urlMatch[0];
	}
	const codeMatch = trimmed.match(/(?:code|device code|user code)\s*[:=]\s*([A-Z0-9-]{4,32})/i);
	if (codeMatch?.[1]) {
		result.userCode = codeMatch[1];
	}
	return result;
}
