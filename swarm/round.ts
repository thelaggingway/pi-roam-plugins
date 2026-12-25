// Only a tiny plan language crosses the Lead -> scheduler boundary. No free-form prompts,
// machine IDs, target threads, tools, filesystem paths or provider choices from model output.
const lenses = {
	implement: "Implement the objective, run relevant tests and report exact changes and remaining risks.",
	regression:
		"Write independent regression tests for the objective. Run them and report results; do not modify production files.",
	isolated: "Implement and test the objective in a dedicated environment because dependencies or services conflict.",
	requirements: "Identify missing requirements and acceptance criteria.",
	dependencies: "Map dependencies and order the work.",
	migration: "Develop a migration and rollback strategy.",
	reliability: "Analyze failure handling and recovery.",
	accessibility: "Identify accessibility considerations.",
	performance: "Propose performance targets and measurements.",
	operations: "Plan monitoring and operational checks.",
	compatibility: "Check interoperability and version compatibility.",
	usability: "Propose a user workflow and identify friction.",
	cost: "Estimate resource and scheduling tradeoffs.",
	documentation: "Draft a concise documentation outline.",
	design: "Propose a concrete design and implementation strategy.",
	tests: "Design tests and identify edge cases.",
	research: "Assess alternatives, tradeoffs and unknowns.",
	review: "Independently review the proposed objective for risks and gaps.",
} as const;
export type Lens = keyof typeof lenses;
export function needsBox(lens: string) {
	return lens === "implement" || lens === "isolated" || lens === "regression";
}
export type Assignment = { lens: Lens; complex: boolean };
export function planPrompt(
	nonce: string,
	objective: string,
	max: number,
	review: boolean,
	build: boolean,
	development = false,
) {
	const options = Object.keys(lenses).filter((l) =>
		l === "review" ? review : build && (development || !needsBox(l)),
	);
	return `Swarm planning ${nonce}\nChoose the smallest useful team, 1 to ${Math.min(max, options.length)} independent assignments. ${development ? "Include implement (shared VM) or isolated (dedicated VM only if dependency conflicts). Optional regression writes independent tests in its own shared VM worktree. All other lenses are text-only." : "All lenses are text-only."} Available lenses: ${options.join(", ")}. For each, set complex=true only when maximum reasoning is warranted. No tools or external actions. Return only a JSON object with exactly two keys: nonce (the string ${nonce}) and jobs (array of objects with exactly lens and complex). Each lens once. Objective:\n${objective}`;
}
export function parsePlan(
	text: string,
	nonce: string,
	max: number,
	review: boolean,
	build: boolean,
	development = false,
): Assignment[] {
	const fail = (): never => {
		throw Error("Invalid or out-of-scope plan. No workers started.");
	};
	if (text.length > 4000) fail();
	let plan: { nonce?: unknown; jobs?: unknown };
	try {
		plan = JSON.parse(text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, "$1"));
	} catch {
		return fail();
	}
	if (
		!plan ||
		plan.nonce !== nonce ||
		Object.keys(plan).length !== 2 ||
		!Array.isArray(plan.jobs) ||
		!plan.jobs.length ||
		plan.jobs.length > max
	)
		return fail();
	const jobs: Assignment[] = [];
	for (const job of plan.jobs) {
		if (
			!job ||
			Object.keys(job).length !== 2 ||
			typeof job.lens !== "string" ||
			!Object.hasOwn(lenses, job.lens) ||
			typeof job.complex !== "boolean" ||
			(job.lens === "review" ? !review : !build || (!development && needsBox(job.lens))) ||
			jobs.some((j) => j.lens === job.lens)
		)
			fail();
		jobs.push({ lens: job.lens, complex: job.complex });
	}
	if (development && jobs.filter((j) => j.lens === "implement" || j.lens === "isolated").length !== 1) fail();
	return jobs;
}
export function assignmentText(lens: Lens, objective: string) {
	if (needsBox(lens))
		return `Swarm development: ${lenses[lens]} Work only in the assigned git worktree. Do not push, deploy, delegate, modify machine settings, access credentials or change other checkouts. Preserve the worktree for review. Objective:\n${objective}`;
	return `Swarm analysis: ${lenses[lens]} No tools, files, delegation, external actions or changes. Respond in text only. Objective:\n${objective}`;
}
