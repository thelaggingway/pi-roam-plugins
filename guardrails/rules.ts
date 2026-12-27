// Pure rule matching engine and built-in starter guardrail presets.

import path from "node:path";
import type { GuardrailPreset, GuardrailRule } from "./contract.ts";

export const OUTSIDE_WORKSPACE_SENTINEL = "$OUTSIDE_WORKSPACE";

export const BUILTIN_PRESETS: readonly GuardrailPreset[] = [
	{
		id: "safe-git",
		name: "Safe Git & Shell",
		description: "Blocks destructive git force-push/hard-reset and root rm -rf; asks before git push.",
		builtin: true,
		rules: [
			{
				id: "deny-rm-root",
				effect: "deny",
				tools: ["bash", "powershell"],
				argRegex: "\\brm\\s+-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\\s+(/|~|\\$HOME)\\b",
				pathPrefix: "",
				reason: "Destructive rm -rf on root or home directory is blocked.",
			},
			{
				id: "deny-git-force",
				effect: "deny",
				tools: ["bash", "powershell"],
				argRegex: "\\bgit\\s+(push\\s+.*(--force|-f\\b)|reset\\s+--hard|clean\\s+-[a-zA-Z]*f)",
				pathPrefix: "",
				reason: "Destructive git force-push, hard reset, or clean is blocked by safe-git preset.",
			},
			{
				id: "ask-git-push",
				effect: "ask",
				tools: ["bash", "powershell"],
				argRegex: "\\bgit\\s+push\\b",
				pathPrefix: "",
				reason: "Confirm before pushing commits to a remote repository.",
			},
		],
	},
	{
		id: "vm-workspace-only",
		name: "VM Workspace Sandbox",
		description:
			"Ideal for parent-locked child/InstaBox VM YOLO threads: blocks writes outside workspace and piped curl-to-shell.",
		builtin: true,
		rules: [
			{
				id: "deny-outside-workspace",
				effect: "deny",
				tools: ["write", "edit", "apply_patch"],
				argRegex: "",
				pathPrefix: OUTSIDE_WORKSPACE_SENTINEL,
				reason: "File mutations outside the assigned workspace directory are blocked.",
			},
			{
				id: "deny-pipe-shell",
				effect: "deny",
				tools: ["bash", "powershell"],
				argRegex: "(curl|wget)\\s+[^|]+\\|\\s*(sh|bash|zsh)",
				pathPrefix: "",
				reason: "Piping remote scripts directly into a shell is blocked.",
			},
			{
				id: "deny-ssh-keys",
				effect: "deny",
				tools: ["read", "write", "edit", "bash"],
				argRegex: "(\\.ssh/id_|authorized_keys|/etc/shadow)",
				pathPrefix: "",
				reason: "Accessing SSH private keys or system shadow files is blocked.",
			},
		],
	},
	{
		id: "read-only-audit",
		name: "Read-Only Audit",
		description: "Blocks file writes, edits, and mutating commands for safe codebase inspection.",
		builtin: true,
		rules: [
			{
				id: "deny-file-mutations",
				effect: "deny",
				tools: ["write", "edit", "apply_patch"],
				argRegex: "",
				pathPrefix: "",
				reason: "Read-only audit mode forbids modifying files.",
			},
			{
				id: "ask-shell",
				effect: "ask",
				tools: ["bash", "powershell"],
				argRegex: "",
				pathPrefix: "",
				reason: "Shell commands require approval in read-only audit mode.",
			},
		],
	},
];

function globToRegex(pattern: string): RegExp {
	const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
	return new RegExp(`^${escaped}$`, "i");
}

function matchesTool(patterns: readonly string[], toolName: string): boolean {
	if (patterns.length === 0) return true;
	return patterns.some((p) => {
		const trimmed = p.trim();
		if (trimmed === "*" || trimmed === "") return true;
		return globToRegex(trimmed).test(toolName);
	});
}

function extractPatchPaths(patchText: string): string[] {
	const found: string[] = [];
	const re = /^\*\*\* (?:Add|Update|Delete) File:\s*(.+)$|^\*\*\* Move to:\s*(.+)$/gm;
	for (const match of patchText.matchAll(re)) {
		const p = (match[1] ?? match[2] ?? "").trim();
		if (p !== "") found.push(p);
	}
	return found;
}

function extractCandidatePaths(args: unknown): string[] {
	if (typeof args === "string") return extractPatchPaths(args);
	if (typeof args !== "object" || args === null) return [];
	const rec = args as Record<string, unknown>;
	const found: string[] = [];
	for (const key of ["path", "file_path", "filePath", "target", "cwd", "dir", "directory"]) {
		const v = rec[key];
		if (typeof v === "string" && v.trim() !== "") found.push(v.trim());
	}
	for (const key of ["patch", "input", "diff", "content"]) {
		const v = rec[key];
		if (typeof v === "string" && v.includes("*** ")) {
			found.push(...extractPatchPaths(v));
		}
	}
	return found;
}

function isOutsideWorkspace(candidate: string, workspaceDir: string): boolean {
	const base = path.resolve(workspaceDir);
	const resolved = path.isAbsolute(candidate) ? path.resolve(candidate) : path.resolve(base, candidate);
	const rel = path.relative(base, resolved);
	return rel.startsWith("..") || path.isAbsolute(rel);
}

function matchesPath(rulePrefix: string, args: unknown, workspaceDir: string | undefined): boolean {
	const trimmed = rulePrefix.trim();
	if (trimmed === "") return true;
	const candidates = extractCandidatePaths(args);
	if (candidates.length === 0) return false;
	if (trimmed === OUTSIDE_WORKSPACE_SENTINEL) {
		if (!workspaceDir) return false;
		return candidates.some((c) => isOutsideWorkspace(c, workspaceDir));
	}
	const resolvedPrefix = path.resolve(trimmed);
	return candidates.some((c) => {
		const resolvedCandidate = path.isAbsolute(c)
			? path.resolve(c)
			: workspaceDir
				? path.resolve(workspaceDir, c)
				: path.resolve(c);
		const rel = path.relative(resolvedPrefix, resolvedCandidate);
		return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
	});
}

function matchesArgRegex(pattern: string, serializedArgs: string): boolean {
	const trimmed = pattern.trim();
	if (trimmed === "") return true;
	try {
		return new RegExp(trimmed, "i").test(serializedArgs);
	} catch {
		return false;
	}
}

export type GuardrailDecision = { readonly matched: false } | { readonly matched: true; readonly rule: GuardrailRule };

/** Evaluates ordered rules against a tool call; first matching rule wins. */
export function evaluateGuardrails(
	rules: readonly GuardrailRule[],
	call: { readonly name: string; readonly arguments: unknown },
	workspaceDir?: string,
): GuardrailDecision {
	if (rules.length === 0) return { matched: false };
	const serialized = typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments ?? {});
	for (const rule of rules) {
		if (!matchesTool(rule.tools, call.name)) continue;
		if (!matchesPath(rule.pathPrefix, call.arguments, workspaceDir)) continue;
		if (!matchesArgRegex(rule.argRegex, serialized)) continue;
		return { matched: true, rule };
	}
	return { matched: false };
}
