// The instabox CLI's own help, read into commands: what each takes, so the page can draw a form for it. Nothing of the
// CLI is written down here but where a command is listed, so one it gains is there by itself.

import type { CliCommand } from "./contract.ts";

/** What `instabox <path> -h` printed as a command; `undefined` for one without help (a shell's completion). */
export function commandIn(path: readonly string[], help: string): CliCommand | undefined {
	const [first = "", ...rest] = help.split("\n");
	const usage = /^Usage: (instabox .*)$/.exec(first)?.[1];
	if (usage === undefined) return undefined;
	const text = rest.join("\n");
	const flagsAt = text.search(/^Flags:$/m);
	const endAt = [flagsAt, text.search(/^Environment:$/m), text.search(/^Examples:$/m)].filter((at) => at >= 0);
	const flags =
		flagsAt < 0 ? [] : flagsIn(text.slice(flagsAt).split("\n").slice(1)).filter(({ name }) => !OWN.has(name));
	const examples = text.split(/^Examples:\n/m)[1]?.split("\n\n")[0] ?? "";
	const named = usage.split(" ").slice(1, 1 + path.length);
	return {
		path: [...path],
		// Another name for a command: its usage says which.
		alias: named.join(" ") !== path.join(" "),
		usage,
		about: text.slice(0, endAt.length === 0 ? undefined : Math.min(...endAt)).trim(),
		takes: takesIn(usage, path.length),
		flags,
		examples: examples
			.split("\n")
			.map((line) => line.trim())
			.filter((line) => line !== ""),
	};
}

/** Drawn as its own control, or no use on a page: how the CLI prints. */
const OWN = new Set(["output", "yes"]);

function flagsIn(lines: readonly string[]): CliCommand["flags"] {
	const flags: CliCommand["flags"] = [];
	for (const line of lines) {
		if (line === "") break;
		// The name, a word for its value unless it is a switch, then at least two spaces and what it does.
		const found = /^ {2}--([a-z][a-z0-9-]*)(?: (\S+))?\s{2,}(\S.*)$/.exec(line);
		if (found === null) continue;
		const [, name = "", value = "", about = ""] = found;
		flags.push({ name, value, about, many: /repeatable/.test(about) });
	}
	return flags;
}

/** The arguments of a usage line, its flags left out: `<id-or-name> <port>`. */
function takesIn(usage: string, words: number): string {
	return usage
		.split(" ")
		.slice(1 + words)
		.join(" ")
		.replaceAll("[flags]", "")
		.replace(/\[-{1,2}[^\]]*\](?:\.\.\.)?/g, "")
		.replace(/^\(|\)$/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** Whether `command` is one the CLI asks about first: it then says `--yes` once the person did. */
export function asksFirst(help: string): boolean {
	return /^ {2}--yes\b/m.test(help);
}

/** Commands intentionally excluded from Pi Roam (API key lifecycle belongs on the official instabox dashboard). */
const BLOCKED_COMMANDS = new Set(["keys", "key"]);
export const isBlockedCommand = (path: readonly string[]): boolean => BLOCKED_COMMANDS.has(path[0] ?? "");

/** Commands that need a terminal of their own: the page gives the line to copy. */
const TERMINAL = new Set(["ssh", "mosh", "login", "computer-use mcp", "mcp start"]);
export const needsTerminal = (path: readonly string[]): boolean => TERMINAL.has(path.join(" "));

/** Ends or takes something away, or costs money at once, whether or not the CLI asks. */
const SERIOUS = new Set([
	..."stop suspend pause restart recover restore resize rm delete logout max-run update".split(" "),
	...["jobs kill", "agent interrupt", "port unpublish", "webhooks rotate", "gpu queue", "ssh-token"],
	..."subscribe plan topup cancel leave role rm-member revoke-invite convert migrate delete"
		.split(" ")
		.map((word) => `workspace ${word}`),
]);
export const isSerious = (path: readonly string[]): boolean => SERIOUS.has(path.join(" "));

/** Ends the machine it names, or cuts it off. */
const ENDING = new Set("stop suspend pause restart recover restore rm delete max-run network".split(" "));
/** Whether the line `argv` would end or cut off one of `own`, the names of the machine Pi runs on. */
export function endsOwn(argv: readonly string[], own: readonly string[]): boolean {
	const line = beforeCommand(argv);
	const ends = ENDING.has(line[0] ?? "") || line.some((word) => /^--?(restart|apply)(=|$)/.test(word));
	return ends && line.some((word) => own.includes(word));
}

/** Flags that would send the sign-in to another server, or trust one that isn't instabox's. */
export function changesServer(argv: readonly string[]): boolean {
	return beforeCommand(argv).some((word) => /^--?(server|ca-cert|insecure-skip-verify)(=|$)/.test(word));
}

/** `argv` up to `--`: what follows runs in the machine and is its own. */
function beforeCommand(argv: readonly string[]): readonly string[] {
	const end = argv.indexOf("--");
	return end < 0 ? argv : argv.slice(0, end);
}

/** `text` as a shell would split it: spaces part words, quotes and `\` keep them. Nothing is expanded. */
export function wordsOf(text: string): string[] {
	const words: string[] = [];
	let word: string | undefined;
	let quote = "";
	for (let at = 0; at < text.length; at++) {
		const sign = text[at]!;
		if (quote !== "") {
			if (sign === quote) quote = "";
			else if (sign === "\\" && quote === '"' && /["\\]/.test(text[at + 1] ?? "")) word += text[++at]!;
			else word += sign;
		} else if (sign === "'" || sign === '"') {
			quote = sign;
			word ??= "";
		} else if (sign === "\\" && at + 1 < text.length) word = (word ?? "") + text[++at]!;
		else if (/\s/.test(sign)) {
			if (word !== undefined) words.push(word);
			word = undefined;
		} else word = (word ?? "") + sign;
	}
	if (word !== undefined) words.push(word);
	return words;
}

/** `argv` as a line to read or paste into a shell. */
export function lineOf(argv: readonly string[]): string {
	return ["instabox", ...argv]
		.map((word) => (/^[\w./:=@,%+-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`))
		.join(" ");
}

/** Where a command is listed, by its first word. One not named here is listed under Other. */
export const GROUPS: readonly (readonly [string, string])[] = [
	[
		"Machines",
		"ls create get rename start stop restart suspend resume wake wait rm fork restore resize auto-suspend max-run network templates gpu run",
	],
	[
		"Work in a machine",
		"exec jobs agent files cp push pull ps history output logs metrics disk ssh mosh ssh-config ssh-cert ssh-token port-forward port computer-use orca",
	],
	["Snapshots and files", "snapshot export volume"],
	["Secrets and access", "secrets identities vault claim webhooks integrations oauth-apps"],
	["Workspace and billing", "workspace usage ci feedback"],
	["The CLI", "whoami login logout version update mcp completion help"],
];
export const OTHER = "Other";
export function groupOf([first = ""]: readonly string[]): string {
	return GROUPS.find(([, words]) => words.split(" ").includes(first))?.[0] ?? OTHER;
}

/** Subcommand names listed under a group help's `Commands:` block (read-only help parsing, never shell completions). */
export function subcommandsIn(help: string): string[] {
	const at = help.search(/^Commands:$/m);
	if (at < 0) return [];
	const names: string[] = [];
	const seen = new Set<string>();
	for (const line of help.slice(at).split("\n").slice(1)) {
		if (line.trim() === "") break;
		const match = /^ {2}([a-z][a-z0-9-]*)(?:\s|$)/.exec(line);
		if (match === null) continue;
		const name = match[1]!;
		if (!seen.has(name)) {
			seen.add(name);
			names.push(name);
		}
	}
	return names;
}

const SECRET_FLAG = /^--?(value|token|password|secret|api-key|key|signing-secret)$/i;
const SECRET_FLAG_EQ = /^(--?(?:value|token|password|secret|api-key|key|signing-secret)=)(.*)$/i;
const TOKEN_PATTERNS: readonly RegExp[] = [
	/\bibk_[A-Za-z0-9_-]{6,}\b/g,
	/\bwhsec_[A-Za-z0-9_-]{6,}\b/g,
	/\bsk-[A-Za-z0-9_-]{8,}\b/g,
	/([?&]_token=)[^&\s"'<>]+/g,
	/(Authorization:\s*Bearer\s+)[^\s"']+/gi,
	/("(?:key|apiKey|api_key|token|secret|signingSecret|signing_secret|password|value)"\s*:\s*")([^"\\]*(?:\\.[^"\\]*)*)(")/gi,
	/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

/** Scrubs secret values from CLI arguments before storing or showing a run's command line. */
export function redactArgv(argv: readonly string[]): string[] {
	const out: string[] = [];
	const isSecretsSet = (argv[0] === "secrets" || argv[0] === "secret") && argv[1] === "set";
	for (let i = 0; i < argv.length; i++) {
		const word = argv[i]!;
		const eq = SECRET_FLAG_EQ.exec(word);
		if (eq !== null) {
			out.push(`${eq[1]}[REDACTED]`);
			continue;
		}
		if (SECRET_FLAG.test(word) && i + 1 < argv.length) {
			out.push(word, "[REDACTED]");
			i += 1;
			continue;
		}
		if (isSecretsSet && i >= 2 && !word.startsWith("-") && word.includes("=")) {
			const cut = word.indexOf("=");
			out.push(`${word.slice(0, cut + 1)}[REDACTED]`);
			continue;
		}
		out.push(scrubText(word));
	}
	return out;
}

/** Scrubs API keys, webhook secrets, private port tokens and PEM keys from stored CLI output. */
export function redactOutput(out: string): string {
	return scrubText(out);
}

function scrubText(text: string): string {
	let clean = text;
	clean = clean.replace(TOKEN_PATTERNS[0]!, "[REDACTED]");
	clean = clean.replace(TOKEN_PATTERNS[1]!, "[REDACTED]");
	clean = clean.replace(TOKEN_PATTERNS[2]!, "[REDACTED]");
	clean = clean.replace(TOKEN_PATTERNS[3]!, "$1[REDACTED]");
	clean = clean.replace(TOKEN_PATTERNS[4]!, "$1[REDACTED]");
	clean = clean.replace(TOKEN_PATTERNS[5]!, "$1[REDACTED]$3");
	clean = clean.replace(TOKEN_PATTERNS[6]!, "[REDACTED PRIVATE KEY]");
	return clean;
}
