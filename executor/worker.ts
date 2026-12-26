// Worker facet for `executor`:
// Exposes the host's authenticated Executor CLI as Code Mode tools (`executor__search`, `executor__describe`,
// `executor__call`, `executor__execute`, `executor__skills`, `executor__resume`, `executor__whoami`) proxied
// through `ExecutorBridge` on the Pi Roam server, so both `This device` and remote InstaBox VM threads share
// the owner's single Executor sign-in with zero credentials on VMs.
// Also contributes a concise `using-executor` PromptSection when enabled in Settings -> Executor.

import { arr, bool, contribute, defineFacet, int, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { chord, defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { ExecutorBridge, type ExecutorCliResult } from "./contract.ts";
import { executorPlugin } from "./plugin.ts";

const EXECUTOR_PROMPT_TEXT = [
	"You have access to the owner's WyrdWerk Executor gateway via `executor__*` tools (proxied through the host CLI; works on both local and remote InstaBox VM sessions).",
	'- Start any Executor-backed task by loading `executor__skills({ app: "boot", name: "boot" })`, `executor__skills({ app: "guide", name: "guide" })`, and `executor__skills({ app: "memory", name: "memory-index" })`.',
	"- Discover live tools with `executor__search` and `executor__describe` before invoking `executor__call` or `executor__execute`.",
	"- If a call pauses for human approval and returns a `requestId` / `approvalUrl`, surface it to the user and continue with `executor__resume` — never re-run the paused call.",
	"- Use shared Knowledge exclusively for durable recall and verified decisions. Follow knowledge/recall and knowledge/capture (Current Notion report first, one shared write, verify receipt). Memory is for temporary coordination only.",
].join("\n");

const CliOutput = obj({
	ok: bool(),
	exitCode: int(),
	stdout: str(),
	stderr: str(),
});

async function invokeCli(
	subcommand: string,
	args: readonly string[],
	stdin: string | undefined,
	context: Parameters<typeof chord>[1],
): Promise<{ readonly ok: boolean; readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
	const res: ExecutorCliResult = await chord(async (ctx) => {
		const bridge = await ctx.get(ExecutorBridge, {});
		try {
			return await bridge.runCli({ subcommand, args: [...args], ...(stdin !== undefined ? { stdin } : {}) }, ctx);
		} finally {
			bridge.release();
		}
	}, context);
	return {
		ok: res.exitCode === 0,
		exitCode: res.exitCode,
		stdout: res.stdout,
		stderr: res.stderr,
	};
}

const executorNamespace = {
	name: "executor",
	description:
		"WyrdWerk Executor CLI & skills gateway proxied through the host sign-in (works on local threads and InstaBox VMs with zero VM credentials). Use `executor__skills`, `executor__search`, `executor__describe`, `executor__call`, `executor__execute`, `executor__resume`, and `executor__whoami`.",
};

const executorTools = [
	defineTool({
		name: "executor__whoami",
		scope: "main",
		description: "Show the active Executor host, organization, scope, and approval mode as JSON.",
		parameters: obj({}),
		structuredOutputSchema: CliOutput,
		replay: "safe",
		execute: async (_args, _api, context) => answered(await invokeCli("whoami", [], undefined, context)),
	}),
	defineTool({
		name: "executor__search",
		scope: "main",
		description:
			"Search Executor app tools by query or namespace. Prints matching tool paths and input schemas as JSON.",
		parameters: obj({
			query: opt(str({ max: 500 })),
			namespace: opt(str({ max: 200 })),
			limit: opt(int()),
			offset: opt(int()),
		}),
		structuredOutputSchema: CliOutput,
		replay: "safe",
		execute: async ({ query, namespace, limit, offset }, _api, context) => {
			const args: string[] = [];
			if (namespace?.trim()) args.push("--namespace", namespace.trim());
			if (limit !== undefined && limit > 0) args.push("--limit", String(limit));
			if (offset !== undefined && offset >= 0) args.push("--offset", String(offset));
			if (query?.trim()) args.push(query.trim());
			return answered(await invokeCli("search", args, undefined, context));
		},
	}),
	defineTool({
		name: "executor__describe",
		scope: "main",
		description: "Inspect full descriptions and TypeScript input/output signatures for up to 20 exact tool paths.",
		parameters: obj({
			paths: arr(str({ min: 1, max: 300 })),
		}),
		structuredOutputSchema: CliOutput,
		replay: "safe",
		execute: async ({ paths }, _api, context) => {
			const cleaned = paths
				.map((p) => p.trim())
				.filter(Boolean)
				.slice(0, 20);
			if (cleaned.length === 0) {
				return answered({ ok: false, exitCode: 1, stdout: "", stderr: "Provide at least one tool path." });
			}
			return answered(await invokeCli("describe", cleaned, undefined, context));
		},
	}),
	defineTool({
		name: "executor__call",
		scope: "main",
		description:
			"Call an exact Executor tool path with a JSON input string (default `{}`). Returns JSON stdout; if paused for approval, continue via `executor__resume`.",
		parameters: obj({
			path: str({ min: 1, max: 300 }),
			inputJson: opt(str({ max: 180_000 })),
		}),
		structuredOutputSchema: CliOutput,
		execute: async ({ path: toolPath, inputJson }, _api, context) => {
			const payload = inputJson !== undefined && inputJson.trim() !== "" ? inputJson : "{}";
			return answered(await invokeCli("call", [toolPath.trim(), "--input-file", "-"], payload, context));
		},
	}),
	defineTool({
		name: "executor__execute",
		scope: "main",
		description:
			"Run a JavaScript program inside Executor where app tools are async functions (e.g., `return await tools.memory.handoffs.list({})`).",
		parameters: obj({
			code: str({ min: 1, max: 180_000 }),
		}),
		structuredOutputSchema: CliOutput,
		execute: async ({ code }, _api, context) => answered(await invokeCli("execute", ["--file", "-"], code, context)),
	}),
	defineTool({
		name: "executor__skills",
		scope: "main",
		description:
			'List all Executor app skills (omit `app`/`name`) or read a specific skill (e.g., `app: "boot", name: "boot"` or `app: "guide", name: "guide"`, optional `file`).',
		parameters: obj({
			app: opt(str({ max: 120 })),
			name: opt(str({ max: 120 })),
			file: opt(str({ max: 300 })),
		}),
		structuredOutputSchema: CliOutput,
		replay: "safe",
		execute: async ({ app, name, file }, _api, context) => {
			const args: string[] = [];
			if (app?.trim()) args.push("--app", app.trim());
			if (name?.trim()) args.push("--name", name.trim());
			if (file?.trim()) args.push("--file", file.trim());
			return answered(await invokeCli("skills", args, undefined, context));
		},
	}),
	defineTool({
		name: "executor__resume",
		scope: "main",
		description:
			"Continue a paused Executor call or execution using its `requestId` and optional `action`/`contentJson`.",
		parameters: obj({
			requestId: str({ min: 1, max: 200 }),
			action: opt(str({ max: 32 })),
			contentJson: opt(str({ max: 100_000 })),
		}),
		structuredOutputSchema: CliOutput,
		execute: async ({ requestId, action, contentJson }, _api, context) => {
			const args = [requestId.trim()];
			if (action?.trim()) args.push("--action", action.trim());
			if (contentJson !== undefined && contentJson.trim() !== "") {
				args.push("--content-file", "-");
				return answered(await invokeCli("resume", args, contentJson, context));
			}
			return answered(await invokeCli("resume", args, undefined, context));
		},
	}),
];

export default defineFacet((host) => {
	contribute(host, executorPlugin.id("tools"), (self) => {
		const bridge = self.get(ExecutorBridge, {});
		let injectPrompt = true;
		self.on(bridge.config, (ev) => {
			if (ev.kind === "value") injectPrompt = ev.value.injectPrompt;
		});

		const extension = defineExtension({
			name: "executor",
			namespace: executorNamespace,
			tools: executorTools,
			sections: [
				{
					key: "using-executor",
					render: async () => (injectPrompt ? EXECUTOR_PROMPT_TEXT : undefined),
				},
			],
		});

		self.contribute(HarnessPlugins, [extension]);
	});
});
