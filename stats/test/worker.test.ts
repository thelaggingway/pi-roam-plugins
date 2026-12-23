import assert from "node:assert/strict";
import { it } from "node:test";
import { isDeepStrictEqual } from "node:util";
import {
	allow,
	constant,
	BACKGROUND_CONTEXT as context,
	defineFacet,
	type SessionId,
	until,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { testPlugin, within } from "@earendil-works/pi-roam/v1/testing";
import { HarnessPlugins, HarnessSettings, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { CompactionDefaults, type GlobalCompaction, StatsRecorder } from "../contract.ts";

it("publishes the initial remote compaction policy, follows changes and clears overrides", async () => {
	const initial = { enabled: true, reserveTokens: 10000, keepRecentTokens: 8000 };
	const server = defineFacet((host) => {
		host.serve(
			CompactionDefaults,
			(_params, _principal, _admitted, self) => {
				const value = self.writable<GlobalCompaction | null>(initial);
				return {
					value: self.derive([value], ([now]) => now),
					canConfigure: constant(true),
					set: async ({ value: next }) => {
						value.set(next);
						return next;
					},
				};
			},
			{ admit: () => constant(allow({ owner: true })) },
		);
		host.serve(StatsRecorder, () => ({ record: async () => null, tools: async () => null, live: async () => null }), {
			admit: () => constant(allow({})),
		});
	});
	const harness = defineFacet((host) => {
		host.serve(HarnessPlugins, { compose: () => new Map() });
		host.serve(SessionHarness, { compose: () => undefined });
		host.serve(HarnessSettings, { compose: (table) => table[0]?.value ?? {} });
	});
	const worker = await testPlugin(
		"stats",
		{
			kind: "worker",
			session: uuidv7() as SessionId,
			server: [{ name: "stats", facet: server }],
			stubs: [{ name: "pi.harness", facet: harness }],
		},
		context,
	);
	try {
		assert.deepEqual(worker.errors, []);
		await worker.root(async (ctx) => {
			const settings = await worker.host.registry(HarnessSettings, ctx);
			const defaults = await ctx.get(CompactionDefaults, {});
			const check = async (expected: unknown) => {
				await until(
					settings,
					(now) => isDeepStrictEqual(now.compaction, expected),
					within("compaction settings", ctx),
				);
				assert.deepEqual(settings.value.compaction, expected);
			};
			await check(initial);
			await defaults.set({ value: { ...initial, keepRecentTokens: 0 } }, ctx);
			await check({ enabled: true, reserveTokens: 10000 });
			await defaults.set({ value: { enabled: false, reserveTokens: 0, keepRecentTokens: 0 } }, ctx);
			await check({ enabled: false });
			await defaults.set({ value: null }, ctx);
			await check(undefined);
		}, context);
		assert.deepEqual(worker.errors, []);
	} finally {
		await worker.close(context);
	}
});
