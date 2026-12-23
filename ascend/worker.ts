// Main conversations only, behind code mode. Every call runs under the worker principal.
import { type Context, defineFacet, obj, SessionId } from "@earendil-works/pi-roam/v1";
import { chord, defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	AgentTriage,
	type Change,
	Group,
	Labels,
	ListArgs,
	ListResult,
	Nest,
	Pin,
	Settle,
	Snooze,
} from "./agent-triage.ts";
import { ascendPlugin } from "./plugin.ts";

const namespace = {
	name: "ascend__triage",
	description:
		"Organize accessible Pi sessions for the sole person in this session. Changes need Editor on each target. No archive or deletion.",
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
			"List visible sessions and their triage. Filter by status, label, group ID, project ID or name search. Times are Unix milliseconds.",
		parameters: ListArgs,
		structuredOutputSchema: ListResult,
		replay: "safe",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AgentTriage, {})).list(args, ctx), context)),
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
export default defineFacet((_host, self) => {
	self.contribute(HarnessPlugins, [
		defineExtension({ name: ascendPlugin.id("triage"), namespace, tools: triageTools }),
	]);
});
