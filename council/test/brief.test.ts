import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { type AdvisorSeat, councilMessage, namedAdvisors } from "../brief.ts";

const model = { provider: "p", model: "m", thinking: "medium" } as unknown as ModelChoice;
const seat = (name: string, lens = "", toolScope?: AdvisorSeat["toolScope"]): AdvisorSeat => ({
	name,
	model,
	lens,
	...(toolScope === undefined ? {} : { toolScope }),
});

describe("council brief generation", () => {
	it("gives every advisor a unique name", () => {
		assert.deepEqual(
			namedAdvisors([seat("Claude"), seat("claude"), seat("!")]).map(({ name }) => name),
			["claude", "claude-2", "advisor"],
		);
	});

	it("enforces read-only tools by default and runs up to two challenge rounds", async () => {
		const question = 'Ship "it"?\n`now`';
		const script = /```js\n([\s\S]*?)\n```/.exec(
			councilMessage(question, [seat("a", "cost"), seat("b", "risk", "chat-only")]),
		)![1]!;
		const toolSets: Record<string, readonly string[]> = {};
		let sends = 0;
		const tools = {
			pi__subagents__tools__spawn: async (args: { name: string; task: string; tools: readonly string[] }) => {
				toolSets[args.name] = args.tools;
				assert.ok(args.task.endsWith(question));
				return { text: "position" };
			},
			pi__subagents__tools__send: async ({ to, message }: { to: string; message: string }) => {
				assert.ok(!message.includes(`## ${to}\n`), "advisors don't see their own response echoed back");
				return { text: `reply\n${sends++ < 2 ? "STANCE: DIFFER" : "STANCE: AGREE"}` };
			},
		};
		const Run = Object.getPrototypeOf(async () => {}).constructor;
		const rounds = (await new Run("tools", script)(tools)) as { name: string; answer: string }[][];
		assert.deepEqual(toolSets, { a: ["read"], b: [] });
		assert.equal(rounds.length, 3);
	});
});
