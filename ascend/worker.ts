// Main conversations only, behind code mode. Every call runs under the worker principal.
import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	obj,
	type RegistryValue,
	SessionId,
} from "@earendil-works/pi-roam/v1";
import { conversationId, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	defineExtension,
	GenerationTask,
	hook,
	ToolTask,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	AgentTriage,
	type Change,
	Group,
	GroupsArgs,
	GroupsResult,
	Labels,
	ListArgs,
	ListResult,
	Nest,
	Pin,
	Settle,
	SmartWorker,
	Snooze,
} from "./agent-triage.ts";
import { ascendPlugin } from "./plugin.ts";
import { pullCommand, pullsNamed, pullsRun } from "./pulls.ts";
import { PullRecorder } from "./pulls-contract.ts";
import { seedTitle } from "./smart-policy.ts";
import { generateSmartTitle } from "./smart-title.ts";

const namespace = {
	name: "ascend__triage",
	description:
		"Organize accessible Pi sessions for the sole person in this session. Changes need Editor on each target. No archive or deletion. Spawn with pi__sessions__session__make, organize with ascend__triage__nest/group/labels, then coordinate with pi__agent_to_agent__messages__send.",
};
const write = { scope: "main", structuredOutputSchema: obj({ session: SessionId }) } as const;

async function change(args: Change, context: Context) {
	await chord(async (ctx) => (await ctx.get(AgentTriage, {})).change(args, ctx), context);
	return answered({ session: args.session });
}

export const triageTools = [
	defineTool({
		name: "ascend__triage__list",
		scope: "main",
		description:
			"List visible sessions and their triage. Filter by status, label, group or machine ID/name, project ID, direct parent or name search. sinceMs/untilMs include both endpoints (Unix ms, active sessions count as now).",
		parameters: ListArgs,
		structuredOutputSchema: ListResult,
		replay: "safe",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AgentTriage, {})).list(args, ctx), context)),
	}),
	defineTool({
		name: "ascend__triage__groups",
		scope: "main",
		description:
			"List your groups, or create a new group with a name and optional color and return it. Use its ID to group sessions.",
		parameters: GroupsArgs,
		structuredOutputSchema: GroupsResult,
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AgentTriage, {})).groups(args, ctx), context)),
	}),
	defineTool({
		...write,
		name: "ascend__triage__settle",
		description: "Set or clear settled. A later answer brings the session back.",
		parameters: obj(Settle),
		execute: (args, _api, context) => change({ kind: "settle", ...args }, context),
	}),
	defineTool({
		...write,
		name: "ascend__triage__snooze",
		description: "Snooze until a Unix time in milliseconds. Null clears.",
		parameters: obj(Snooze),
		execute: (args, _api, context) => change({ kind: "snooze", ...args }, context),
	}),
	defineTool({
		...write,
		name: "ascend__triage__pin",
		description: "Set or clear a pin.",
		parameters: obj(Pin),
		execute: (args, _api, context) => change({ kind: "pin", ...args }, context),
	}),
	defineTool({
		...write,
		name: "ascend__triage__group",
		description: "Assign an existing group ID. Null ungroups.",
		parameters: obj(Group),
		execute: (args, _api, context) => change({ kind: "group", ...args }, context),
	}),
	defineTool({
		...write,
		name: "ascend__triage__labels",
		description: "Add or remove labels case-insensitively, preserving others. Maximum 20 labels.",
		parameters: obj(Labels),
		execute: (args, _api, context) => change({ kind: "labels", ...args }, context),
	}),
	defineTool({
		...write,
		name: "ascend__triage__nest",
		description: "Nest one level deep under another editable session. Null unnests.",
		parameters: obj(Nest),
		execute: (args, _api, context) => change({ kind: "nest", ...args }, context),
	}),
];
// Record links only. GitHub work never runs on the tool or generation path.
async function record(urls: string[], changed: boolean, context: Context, number?: number) {
	if (!urls.length && !changed) return;
	try {
		await chord(
			async (ctx) => (await ctx.get(PullRecorder, {})).record({ urls, changed, ...(number ? { number } : {}) }, ctx),
			context,
		);
	} catch {
		/* Telemetry is optional, even when the server is offline. */
	}
}
export const pullHooks = [
	hook(GenerationTask, {
		beforeRequest: async ({ messages }, _api, context) => {
			// Only the trailing user input, never links from previous turns, tool output or assistant text.
			const texts: string[] = [];
			for (let i = messages.length - 1; i >= 0; i--) {
				const message = messages[i]!;
				if (message.role !== "user") break;
				if (typeof message.content === "string") texts.push(message.content);
				else for (const part of message.content) if (part.type === "text") texts.push(part.text);
			}
			if (texts.length) await record(pullsNamed(texts.join("\n")), false, context);
			return undefined;
		},
	}),
	hook(ToolTask, {
		afterTool: async (call, result, _api, context) => {
			const script = call.arguments.command;
			if (result.isError || (call.name !== "bash" && call.name !== "powershell") || typeof script !== "string")
				return;
			const command = pullCommand(script);
			if (!command) return;
			const value = result.structuredOutput;
			const output =
				value && typeof value === "object" && "output" in value && typeof value.output === "string"
					? value.output
					: "";
			await record(pullsRun(script, output), command.changed, context, command.number);
			return undefined;
		},
	}),
];
export default defineFacet((host, self) => {
	let runtime: RegistryValue<WorkerRuntime> | undefined;
	let settings: RegistryValue<SessionSettings | undefined | null> | undefined;
	let busy: { value: number; set(n: number): void } | undefined;
	contribute(host, ascendPlugin.id("smart-activity"), (scope) => {
		runtime = scope.registry(WorkerRuntime);
		settings = scope.registry(SessionSettings);
		const count = scope.writable(0);
		busy = count;
		scope.contribute(WorkerBusy, count);
	});
	const smartHook = hook(GenerationTask, {
		onRunEnd: async (end, api, context) => {
			const current = settings?.value;
			if (
				!current?.known ||
				api.conversationId !== conversationId(current.main) ||
				end.kind !== "answered" ||
				end.reason !== "answer" ||
				end.cut
			)
				return;
			try {
				const page = await api.entries(
					{ order: "ascending", minEntryId: end.first, maxEntryId: end.answer },
					16,
					undefined,
					context,
				);
				const input = page.items.find((e) => inputAuthor(e)?.kind === "person");
				const content = input?.model?.[0]?.content;
				if (!input || !content || typeof content === "string") return;
				const said = saidParts<{ type: string; text?: string }>(content, input)[0]?.text?.trim();
				if (!said) return;
				const answer = await api.entry(end.answer, context);
				const parts = answer?.model?.find((m) => m.role === "assistant")?.content;
				const reply =
					typeof parts === "string" ? parts : parts?.map((p) => (p.type === "text" ? p.text : "")).join(" ");
				if (!reply?.trim()) return;
				const entry = Number(end.answer);
				const seed = seedTitle(said);
				const excerpt = `Request: ${said.slice(0, 1180)}\nReply: ${reply.slice(0, 800)}`;
				const count = busy;
				if (!count || !runtime) return;
				count.set(count.value + 1);
				void runtime.value.host
					.root(async (ctx) => {
						const remote = await ctx.get(SmartWorker, {});
						const plan = await remote.plan({ entry, seed }, ctx);
						await Promise.allSettled([
							plan.labels ? remote.label({ entry, excerpt }, ctx) : undefined,
							(async () => {
								if (!plan.model) return;
								const title = await generateSmartTitle(api.models, plan.model, excerpt, ctx.abortSignal);
								if (title) await remote.title({ entry, seed, title }, ctx);
							})(),
						]);
					}, BACKGROUND_CONTEXT)
					.catch(() => {})
					.finally(() => count.set(count.value - 1));
			} catch {
				/* Never affect the main response. */
			}
		},
	});

	self.contribute(HarnessPlugins, [
		defineExtension({
			name: ascendPlugin.id("triage"),
			namespace,
			tools: triageTools,
			hooks: [...pullHooks, smartHook],
		}),
	]);
});
