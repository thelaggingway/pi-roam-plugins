// Council brief builder: independent advisors (defaulting to enforced read-only tools `["read"]`) answer,
// challenge each other up to two rounds while they differ, and the Lead weighs the evidence into a Verdict.

import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";

export type AdvisorToolScope = "read-only" | "chat-only";

export type AdvisorSeat = {
	readonly name: string;
	readonly model: ModelChoice;
	/** What angle this advisor argues from: "security", "cost", "architecture". */
	readonly lens: string;
	/** Defaults to `"read-only"` (`["read"]`) so council advisors cannot mutate files. */
	readonly toolScope?: AdvisorToolScope;
};

const AGREE = "STANCE: AGREE";
const DIFFER = "STANCE: DIFFER";

export function advisorName(text: string): string {
	return (
		text
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 40) || "advisor"
	);
}

export function namedAdvisors(seats: readonly AdvisorSeat[]): AdvisorSeat[] {
	const taken = new Set<string>();
	return seats.map((seat) => {
		const base = advisorName(seat.name);
		let name = base;
		for (let count = 2; taken.has(name); count++) name = `${base}-${count}`;
		taken.add(name);
		return { ...seat, name };
	});
}

export function councilMessage(question: string, seats: readonly AdvisorSeat[]): string {
	const resolved = namedAdvisors(seats).map(({ name, model, lens, toolScope }) => ({
		name,
		model,
		lens,
		tools: toolScope === "chat-only" ? [] : ["read"],
	}));
	const script = `const question = ${JSON.stringify(question)};
const seats = ${JSON.stringify(resolved)};
const said = (answer) => answer.text ?? "(no answer: " + (answer.error ?? "unknown") + ")";
const ask = (work) => Promise.all(work.map((one) => one.catch((error) => ({ error: String(error) }))));
const opening = await ask(seats.map(({ name, model, lens, tools: allow }) => tools.pi__subagents__tools__spawn({
	name, model, tools: allow, wait: true,
	task: "You are " + name + ", one advisor of a council." + (lens ? " Your angle: " + lens + "." : "") +
		" Answer on your own, from evidence where there is any: read files if helpful, change nothing. Say what you recommend, why, and what would change your mind. Under 250 words.\\n\\nThe question: " + question,
})));
const rounds = [seats.map(({ name }, at) => ({ name, answer: said(opening[at]) }))];
for (let round = 1; round <= 2; round++) {
	const last = rounds.at(-1);
	const next = await ask(seats.map(({ name }) => tools.pi__subagents__tools__send({
		to: name, wait: true,
		message: "The other advisors said:\\n\\n" + last.filter((one) => one.name !== name).map((one) => "## " + one.name + "\\n" + one.answer).join("\\n\\n") +
			"\\n\\nSay where you agree, challenge what is unsupported, and change your mind where they are right. Under 180 words. End with a line of its own: ${AGREE} or ${DIFFER}",
	})));
	rounds.push(seats.map(({ name }, at) => ({ name, answer: said(next[at]) })));
	if (!rounds.at(-1).some(({ answer }) => answer.includes(${JSON.stringify(DIFFER)}))) break;
}
return rounds;`;
	return `${question}

---

You chair a council on the question above: ${resolved.map(({ name }) => name).join(", ")}. Advisors run read-only; change no files.

1. Run this script once, exactly as it is. It asks each advisor, then lets them challenge each other up to twice while they differ.

\`\`\`js
${script}
\`\`\`

2. Then write the outcome, short: **Verdict** (what to do), **Why** (the evidence that decided it), **Where they differed** (and who was right, or that it stays open), **Next step**. Weigh the arguments; don't count votes. If an advisor gave no answer, say so.

When I follow up, ask the advisors again with \`pi__subagents__tools__send\` (\`wait: true\`) where their view matters.`;
}
