// Worker facet for `automations`:
// Exposes Code Mode tools (`automations__list`, `create`, `update`, `toggle`, `delete`, `run_now`, `runs`)
// so an owner's exclusive agent can create, fine-tune, pause, and trigger 24/7 host-scheduled automations
// directly from chat, synced live with the central Automations dashboard.

import { arr, bool, contribute, defineFacet, int, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { chord, defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	AutomationCreateInput,
	AutomationRecord,
	AutomationRunRecord,
	AutomationsHub,
	AutomationUpdateInput,
} from "./contract.ts";
import { automationsPlugin } from "./plugin.ts";

const automationsNamespace = {
	name: "automations",
	description:
		"Manage 24/7 host-scheduled Pi Roam automations (default timezone `Australia/Sydney`, shown alongside `Asia/Kolkata` IST in the dashboard). Supports `fixed_time` (with weekdays), `interval`, and `once` schedules, explicit model/provider/thinking choice, and local folder or fresh InstaBox VM targeting.",
};

const automationTools = [
	defineTool({
		name: "automations__list",
		scope: "main",
		description:
			"List all configured scheduled automations with their schedule, timezone, model, target, and next run time.",
		parameters: obj({}),
		structuredOutputSchema: obj({ automations: arr(AutomationRecord) }),
		replay: "safe",
		execute: async (_args, _api, context) => {
			const automations = await chord(async (ctx) => {
				const hub = await ctx.get(AutomationsHub, {});
				try {
					return await hub.listTasks({}, ctx);
				} finally {
					hub.release();
				}
			}, context);
			return answered({ automations });
		},
	}),
	defineTool({
		name: "automations__create",
		scope: "main",
		description:
			'Create a new 24/7 host-scheduled automation. Defaults timezone to `Australia/Sydney` (secondary display `Asia/Kolkata`). Example `schedule`: `{ type: "fixed_time", timeOfDay: "09:00", weekdays: [1,2,3,4,5] }` or `{ type: "interval", everyMinutes: 60 }`.',
		parameters: AutomationCreateInput,
		structuredOutputSchema: AutomationRecord,
		execute: async (input, _api, context) => {
			const created = await chord(async (ctx) => {
				const hub = await ctx.get(AutomationsHub, {});
				try {
					return await hub.create(input, ctx);
				} finally {
					hub.release();
				}
			}, context);
			return answered(created);
		},
	}),
	defineTool({
		name: "automations__update",
		scope: "main",
		description:
			"Update an existing automation's prompt, schedule, timezone, model, target folder/VM, or enabled state.",
		parameters: AutomationUpdateInput,
		structuredOutputSchema: AutomationRecord,
		execute: async (patch, _api, context) => {
			const updated = await chord(async (ctx) => {
				const hub = await ctx.get(AutomationsHub, {});
				try {
					return await hub.update(patch, ctx);
				} finally {
					hub.release();
				}
			}, context);
			return answered(updated);
		},
	}),
	defineTool({
		name: "automations__toggle",
		scope: "main",
		description: "Enable or pause a scheduled automation by ID.",
		parameters: obj({
			id: str({ min: 1, max: 120 }),
			enabled: bool(),
		}),
		structuredOutputSchema: AutomationRecord,
		execute: async ({ id, enabled }, _api, context) => {
			const updated = await chord(async (ctx) => {
				const hub = await ctx.get(AutomationsHub, {});
				try {
					return await hub.update({ id, enabled }, ctx);
				} finally {
					hub.release();
				}
			}, context);
			return answered(updated);
		},
	}),
	defineTool({
		name: "automations__delete",
		scope: "main",
		description: "Delete a scheduled automation by ID.",
		parameters: obj({ id: str({ min: 1, max: 120 }) }),
		structuredOutputSchema: obj({ ok: bool() }),
		execute: async ({ id }, _api, context) => {
			const ok = await chord(async (ctx) => {
				const hub = await ctx.get(AutomationsHub, {});
				try {
					return await hub.remove({ id }, ctx);
				} finally {
					hub.release();
				}
			}, context);
			return answered({ ok });
		},
	}),
	defineTool({
		name: "automations__run_now",
		scope: "main",
		description: "Trigger an automation immediately and return its run record (including the spawned `sessionId`).",
		parameters: obj({ id: str({ min: 1, max: 120 }) }),
		structuredOutputSchema: AutomationRunRecord,
		execute: async ({ id }, _api, context) => {
			const run = await chord(async (ctx) => {
				const hub = await ctx.get(AutomationsHub, {});
				try {
					return await hub.runNow({ id, trigger: "agent" }, ctx);
				} finally {
					hub.release();
				}
			}, context);
			return answered(run);
		},
	}),
	defineTool({
		name: "automations__runs",
		scope: "main",
		description: "List recent automation run records (optionally filtered to a single `automationId`).",
		parameters: obj({
			automationId: opt(str({ max: 120 })),
			limit: opt(int({ min: 1, max: 100 })),
		}),
		structuredOutputSchema: obj({ runs: arr(AutomationRunRecord) }),
		replay: "safe",
		execute: async ({ automationId, limit }, _api, context) => {
			const runs = await chord(async (ctx) => {
				const hub = await ctx.get(AutomationsHub, {});
				try {
					return await hub.listRuns(
						{
							...(automationId !== undefined ? { automationId } : {}),
							...(limit !== undefined ? { limit } : {}),
						},
						ctx,
					);
				} finally {
					hub.release();
				}
			}, context);
			return answered({ runs });
		},
	}),
];

export default defineFacet((host) => {
	contribute(host, automationsPlugin.id("tools"), (self) => {
		const extension = defineExtension({
			name: "automations",
			namespace: automationsNamespace,
			tools: automationTools,
		});
		self.contribute(HarnessPlugins, [extension]);
	});
});
