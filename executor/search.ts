import type { ContextItem, ContextReport } from "../context-hub/contract.web.ts";
import type { ExecutorCliResult } from "./contract.ts";

const paths = { memory: "tools.workspace.recall", notion: 'tools.notion.mcp["notion-search"]' } as const;
export type SearchKind = "tools" | keyof typeof paths;
type Run = (request: {
	subcommand: "search" | "describe" | "call";
	args: string[];
	stdin?: string;
}) => Promise<ExecutorCliResult>;
type Result = { paused: boolean; report: ContextReport };
type Row = Record<string, unknown>;
function row(value: unknown): Row {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected object");
	return value as Row;
}
function rows(value: unknown) {
	if (!Array.isArray(value)) throw new Error("Expected list");
	return value.slice(0, 100).map(row);
}
function clean(value: unknown) {
	if (
		typeof value !== "string" ||
		/(?:bearer\s+|(?:password|secret|api[_ -]?key|token)\s*[:=]|(?:sk-|ghp_|ntn_|secret_|xox[baprs]-)[\w-]{10,}|-----BEGIN .*PRIVATE KEY)/i.test(
			value,
		)
	)
		return "";
	return value.replace(/\s+/g, " ").trim().slice(0, 180);
}
export function validQuery(query: string) {
	return (
		!!query.trim() &&
		query.length <= 200 &&
		!query.trim().startsWith("-") &&
		!/[\r\n\0]/.test(query) &&
		!!clean(query)
	);
}
function itemsFor(kind: SearchKind, data: unknown): ContextItem[] {
	const list =
		kind === "tools" ? row(data).items : kind === "memory" ? data : row(row(data).structuredContent).results;
	const items = new Map<string, ContextItem>();
	for (const item of rows(list)) {
		if (kind === "tools") {
			const path = item.path;
			if (
				typeof path !== "string" ||
				path.length > 300 ||
				!/^tools(?:\.[\w$-]+|\["[\w.$:-]+"\])+$/.test(path) ||
				!clean(path)
			)
				continue;
			items.set(path, { id: path, label: path, hint: clean(item.description), text: path });
		} else {
			const id = item.id;
			const label = clean(item.title);
			if (typeof id !== "string" || !/^[\w:-]{1,128}$/.test(id) || !clean(id) || !label) continue;
			if (kind === "notion") {
				const page = id.replaceAll("-", "");
				if (item.type !== "page" || !/^[a-f\d]{32}$/i.test(page)) continue;
				const url = `https://www.notion.so/${page}`;
				items.set(id, { id, label, hint: url, text: `${label} — ${url}` });
			} else items.set(id, { id, label, hint: clean(item.kind), text: `Workspace memory: ${label} (${id})` });
		}
		if (items.size >= 30) break;
	}
	return [...items.values()];
}

function inputFor(kind: keyof typeof paths, query: string, description: Row) {
	const matches = rows(description.items).filter((item) => item.path === paths[kind]);
	const signature = matches[0]?.signature;
	if (matches.length !== 1 || typeof signature !== "string" || !signature.startsWith("(input:")) return;
	const input = signature.split("): Promise")[0]?.replace(/\/\*[\s\S]*?\*\//g, "") ?? "";
	if (kind === "memory") {
		if (/\btext\??:\s*string\b/.test(input) && /\blimit\??:\s*number\b/.test(input) && !/\baccountId\b/.test(input))
			return { text: query, limit: 12 };
		return;
	}
	const accounts = [...input.matchAll(/\baccountId\??\s*:/g)];
	const accountId = input.match(/\baccountId:\s*"(acc_[a-z0-9-]+)"\s*,/i)?.[1];
	if (accounts.length === 1 && accountId && /\binput:\s*\{[^{}]*\bquery\??:\s*string\b/.test(input))
		return { accountId, input: { query } };
}

class Pending extends Error {}
function pending(value: unknown, depth = 0): boolean {
	if (!value || typeof value !== "object" || depth > 5) return false;
	const obj = value as Row;
	if (
		obj.requestId ||
		obj.approvalUrl ||
		obj.approval_url ||
		obj.request_id ||
		obj.pendingApproval ||
		/pending|paused|approval|waiting/i.test(String(obj.status ?? obj.kind))
	)
		return true;
	return [obj.execution, obj.value, obj.error, obj.approval, obj.result].some((part) => pending(part, depth + 1));
}
function decode(result: ExecutorCliResult) {
	let response: Row | undefined;
	for (const output of [result.stderr, result.stdout]) {
		if (!output) continue;
		let parsed: Row;
		try {
			parsed = row(JSON.parse(output));
		} catch {
			if (/approval[_ -]?url|request[_ -]?id|pending[_ -]?approval|approval[_ -]?required|paused/i.test(output))
				throw new Pending();
			continue;
		}
		if (pending(parsed)) throw new Pending();
		if (output === result.stdout) response = parsed;
	}
	if (!response || result.exitCode !== 0 || response.error || response.ok === false)
		throw new Error("Invalid CLI response");
	return response;
}
function notice(message: string, paused = false): Result {
	return { paused, report: { items: [], notice: message } };
}
export async function searchExecutor(kind: SearchKind, query: string, run: Run): Promise<Result> {
	if (!validQuery(query)) return notice("Enter a search query without credentials.");
	try {
		const discovery = decode(
			await run({
				subcommand: "search",
				args:
					kind === "tools"
						? ["--limit", "30", query]
						: ["--namespace", kind === "memory" ? "workspace" : "notion", "--limit", "100"],
			}),
		);
		let data: unknown = discovery;
		if (kind !== "tools") {
			const path = paths[kind];
			// The CLI may cap a page by bytes, even for --limit 100. Follow only a bounded, increasing offset.
			let page = discovery;
			let offset = 0;
			for (let i = 0; i < 4 && !rows(page.items).some((item) => item.path === path) && page.next; i++) {
				const next = row(page.next).offset;
				if (typeof next !== "number" || !Number.isSafeInteger(next) || next <= offset || next > 500) break;
				offset = next;
				page = decode(
					await run({
						subcommand: "search",
						args: [
							"--namespace",
							kind === "memory" ? "workspace" : "notion",
							"--limit",
							"100",
							"--offset",
							String(offset),
						],
					}),
				);
			}
			if (rows(page.items).filter((item) => item.path === path).length !== 1)
				return notice("Search tool unavailable or ambiguous.");
			const description = decode(await run({ subcommand: "describe", args: [path] }));
			const input = inputFor(kind, query, description);
			if (!input) return notice("Could not verify a unique account and compatible search schema.");
			const response = decode(
				await run({ subcommand: "call", args: [path, "--input-file", "-"], stdin: JSON.stringify(input) }),
			);
			const execution = row(response.execution);
			const tool = row(execution.value);
			if (
				response.status !== "completed" ||
				execution.ok !== true ||
				tool.path !== path ||
				tool.ok !== true ||
				(kind === "notion" && row(tool.value).isError)
			)
				throw new Error("Search failed");
			data = tool.value;
		}
		const items = itemsFor(kind, data);
		return items.length ? { paused: false, report: { items } } : notice("No matching references.");
	} catch (error) {
		return error instanceof Pending
			? notice("Approval pending. Continue in Executor; do not repeat this search.", true)
			: notice("Executor search unavailable. Check your sign-in and tool access.");
	}
}
