import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { defaults } from "../smart-config.ts";
import { classifyWithProvider } from "../typesafe.worker.ts";

const config = {
	...defaults,
	labels: true,
	limit: 2,
	rules: ["Tests", "Skip", "Tools", "Research"].map((name) => ({
		name,
		description: `About ${name}`,
		enabled: name !== "Skip",
	})),
};
const row = {
	provider: "held",
	providerName: "TypeSafe",
	name: "TypeSafe",
	models: [{ type: "classifier", model: "jev-latest", input: ["text"] }],
};
const model = {
	provider: "held",
	id: "jev-latest",
	api: "typesafe-system-one",
	baseUrl: "https://api.typesafe.ai/v1/",
};
type Params = Parameters<typeof classifyWithProvider>;
function fixture() {
	const state = { rows: [row], model, denied: false, stopReason: "stop", scores: [0.85, 0.98, 0.8] };
	const calls: unknown[][] = [];
	const typed = {
		list: async (type: string) => (type === "classifier" ? state.rows : []),
		model: async (provider: string, id: string, type: string) => {
			if (state.denied || provider !== model.provider || id !== model.id || type !== "classifier")
				throw new Error("denied");
			return state.model;
		},
	} as unknown as Params[1];
	const models = {
		classify: async (...args: unknown[]) => {
			calls.push(args);
			return {
				stopReason: state.stopReason,
				answers: Object.fromEntries(
					state.scores.map((probability, i) => [`label_${i}`, { type: "bool", probability }]),
				),
			};
		},
	} as unknown as Params[0];
	return {
		state,
		calls,
		run: (settings = config, context = BACKGROUND_CONTEXT) =>
			classifyWithProvider(models, typed, "excerpt", settings, context),
	};
}

it("uses the held Jev classifier for one batch of enabled rules and ranks independent probabilities", async () => {
	const { state, calls, run } = fixture();
	assert.deepEqual(await run(), ["Tools", "Tests"]);
	assert.equal(calls.length, 1);
	const [sent, request, options] = calls[0]!;
	assert.equal(sent, model);
	const { questions, state: input } = request as {
		questions: Record<string, { type: string; criteria: { true: string } }>;
		state: unknown;
	};
	assert.deepEqual(input, { conversation: "excerpt" });
	assert.equal(Object.keys(questions).length, 3);
	assert.equal(questions.label_1?.type, "bool");
	assert.equal(questions.label_1?.criteria.true, "Tools: About Tools");
	assert.doesNotMatch(JSON.stringify(request), /Skip/);
	assert.ok((options as { signal: AbortSignal }).signal instanceof AbortSignal);
	state.scores = [0.99, 0.9, 1];
	assert.deepEqual(await run(), ["Research", "Tests"]);
	state.scores = [0, 0, 0];
	assert.deepEqual(await run(), []);
});

it("never dispatches on opt-out, cancellation, ambiguity, denial, spoofed name or mismatched endpoint", async () => {
	const { state, calls, run } = fixture();
	assert.equal(await run({ ...config, labels: false }), undefined);
	assert.equal(await run(config, withAbortSignal(AbortSignal.abort(), BACKGROUND_CONTEXT)), undefined);
	for (const rows of [[], [row, row], [{ ...row, providerName: "Other" }], [{ ...row, models: [] }]]) {
		state.rows = rows;
		assert.equal(await run(), undefined);
	}
	state.rows = [row];
	state.denied = true;
	assert.equal(await run(), undefined);
	state.denied = false;
	state.model = { ...model, baseUrl: "https://example.invalid" };
	assert.equal(await run(), undefined);
	assert.equal(calls.length, 0);
});

it("does not clear labels on provider failure, partial responses or invalid probabilities", async () => {
	const { state, run } = fixture();
	state.stopReason = "error";
	assert.equal(await run(), undefined);
	state.stopReason = "stop";
	for (const scores of [
		[1, 1],
		[1, 1, NaN],
		[1, 1, -1],
		[1, 1, 1.01],
	]) {
		state.scores = scores;
		assert.equal(await run(), undefined);
	}
});

it("keeps a hard 65% cutoff even if nothing qualifies", async () => {
	const { state, run } = fixture();
	state.scores = [0.6499, 0.65, 0.2];
	assert.deepEqual(await run(), ["Tools"]);
	state.scores = [0.6499, 0.3, 0.2];
	assert.deepEqual(await run(), []);
});
