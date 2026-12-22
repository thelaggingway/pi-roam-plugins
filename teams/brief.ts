// The first message of a team's session. A council and a swarm are ordinary Pi sessions: the lead is the session's main
// agent, the others its subagents, each on its own model. So nothing here runs a debate or a queue: the message tells
// the lead how, the council's rounds as one script it runs as it is.

import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";

export type Seat = {
	readonly name: string;
	readonly model: ModelChoice;
	/** What this one looks for, or is given: "security", "tests". */
	readonly lens: string;
};

const AGREE = "STANCE: AGREE";
const DIFFER = "STANCE: DIFFER";

/** `text` as a subagent's name: short, no spaces. */
export function seatName(text: string): string {
	return (
		text
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 40) || "advisor"
	);
}

/** `seats` with names of their own: a second "glm" is "glm-2". */
export function named(seats: readonly Seat[]): Seat[] {
	const taken = new Set<string>();
	return seats.map((seat) => {
		const base = seatName(seat.name);
		let name = base;
		for (let count = 2; taken.has(name); count++) name = `${base}-${count}`;
		taken.add(name);
		return { ...seat, name };
	});
}

export function councilMessage(question: string, seats: readonly Seat[]): string {
	const script = `const question = ${JSON.stringify(question)};
const seats = ${JSON.stringify(named(seats))};
const said = (answer) => answer.text ?? "(no answer: " + (answer.error ?? "unknown") + ")";
const ask = (work) => Promise.all(work.map((one) => one.catch((error) => ({ error: String(error) }))));
const opening = await ask(seats.map(({ name, model, lens }) => tools.pi__subagents__tools__spawn({
	name, model, wait: true,
	task: "You are " + name + ", one advisor of a council." + (lens ? " Your angle: " + lens + "." : "") +
		" Answer on your own, from evidence where there is any: read files or run read-only commands if the question is about them, change nothing. Say what you recommend, why, and what would change your mind. Under 250 words.\\n\\nThe question: " + question,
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

You chair a council on the question above: ${named(seats)
		.map(({ name }) => name)
		.join(", ")}. The advisors are subagents, each on its own model. Change no files.

1. Run this script once, exactly as it is. It asks each advisor, then lets them answer each other, up to twice while they differ.

\`\`\`js
${script}
\`\`\`

2. Then write the outcome, short: **Verdict** (what to do), **Why** (the evidence that decided it), **Where they differed** (and who was right, or that it stays open), **Next step**. Weigh the arguments; don't count votes. If an advisor gave no answer, say so.

When I follow up, ask the advisors again with \`pi__subagents__tools__send\` (\`wait: true\`) where their view matters.`;
}

export function swarmMessage(
	job: string,
	seats: readonly Seat[],
	{ atOnce, planFirst }: { readonly atOnce: number; readonly planFirst: boolean },
): string {
	const lanes = named(seats).map(({ name, model, lens }) => ({ lane: name, model, ...(lens ? { for: lens } : {}) }));
	return `${job}

---

You lead a swarm on the job above. You plan, hand out and check; your workers do the work.

- Workers are subagents. Start one with \`tools.pi__subagents__tools__spawn({ name, task, model })\` and a \`model\` from these lanes, taking turns between them unless a lane says what it is for:

\`\`\`json
${JSON.stringify(lanes, null, 1)}
\`\`\`

- At most ${atOnce} work at the same time. Name each after its part ("tests", "docs"), give it everything it needs to know, the files that are its own and the ones it must not touch: they share this folder.
- When a worker is done, check its work yourself: read the changes and run the tests. Send it back with \`pi__subagents__tools__send\` if something is wrong.
- ${
		planFirst
			? "First answer with the plan alone: the parts, who does which, how you will check them. Start no worker until I say go."
			: "Start now: split the job into parts that don't overlap, then hand them out."
	}
- At the end say what changed, what you checked and how, and what is left.`;
}
