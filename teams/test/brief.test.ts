import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { councilMessage, named, type Seat, swarmMessage } from "../brief.ts";

const model = { provider: "p", model: "m", thinking: "low" } as unknown as ModelChoice;
const seat = (name: string, lens = ""): Seat => ({ name, model, lens });

describe("a team's first message", () => {
	it("gives every seat a name of its own", () => {
		assert.deepEqual(
			named([seat("GLM Flash"), seat("glm-flash"), seat("!")]).map(({ name }) => name),
			["glm-flash", "glm-flash-2", "advisor"],
		);
	});

	/** Runs the council's script as the lead would, on stand-in tools. */
	const run = async (question: string, stance: (round: number) => string) => {
		const script = /```js\n([\s\S]*?)\n```/.exec(councilMessage(question, [seat("a", "cost"), seat("b")]))![1]!;
		const calls: string[] = [];
		let sends = 0;
		const tools = {
			pi__subagents__tools__spawn: async (args: { name: string; task: string }) => {
				calls.push(`spawn ${args.name}`);
				assert.ok(args.task.endsWith(question));
				if (args.name === "b") throw new Error("no such model");
				return { text: "wait" };
			},
			pi__subagents__tools__send: async ({ to, message }: { to: string; message: string }) => {
				calls.push(`send ${to}`);
				assert.ok(!message.includes(`## ${to}\n`), "nobody is shown their own answer");
				return { text: `ok\n${stance(Math.floor(sends++ / 2))}` };
			},
		};
		const Run = Object.getPrototypeOf(async () => {}).constructor;
		return { calls, rounds: (await new Run("tools", script)(tools)) as { name: string; answer: string }[][] };
	};

	it("runs one round of answers to each other where they agree, two where they differ", async () => {
		const question = 'Ship "it"?\n`now` \\n later';
		const agreed = await run(question, () => "STANCE: AGREE");
		assert.deepEqual(agreed.calls, ["spawn a", "spawn b", "send a", "send b"]);
		assert.match(agreed.rounds[0]![1]!.answer, /no answer: Error: no such model/);
		const differed = await run(question, () => "STANCE: DIFFER");
		assert.equal(differed.rounds.length, 3, "the opening, then two rounds at most");
	});

	it("tells a swarm its lanes, its limit and whether to wait", () => {
		const message = swarmMessage("Do it", [seat("fast", "tests")], { atOnce: 2, planFirst: true });
		assert.match(message, /At most 2 work/);
		assert.match(message, /Start no worker until I say go/);
		assert.match(message, /"for": "tests"/);
	});
});
