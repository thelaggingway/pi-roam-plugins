// Spaces-inspired Swarm brief builder: one Lead orchestrator spawns parallel subagent workers with granular
// per-worker model + thinking, optional machine/folder override, tool scope (all / read-only / chat-only),
// context mode (fresh vs fork), and optional ACP worker delegation via `yash__acp__session__*` Code Mode tools.

import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { LocationChoice } from "@earendil-works/pi-roam/v1/sessions";

export type ToolScope = "all" | "read-only" | "chat-only";
export type ContextMode = "fresh" | "fork";

export type WorkerSeat = {
	readonly name: string;
	readonly model: ModelChoice;
	/** What this worker lane is responsible for: "backend", "tests", "review". */
	readonly lens: string;
	/** Optional machine/folder override for this worker (e.g. a dedicated InstaBox VM or Tailscale SSH host). */
	readonly location?: LocationChoice | null;
	/** Tool permission preset passed to `spawn({ tools })`. */
	readonly toolScope?: ToolScope;
	/** Whether to start clean (`fresh`) or fork from the Lead's context (`fork`). */
	readonly context?: ContextMode;
	/** Optional Architecture-C ACP provider id/name if this lane should delegate to an ACP agent instead of a subagent. */
	readonly acpProviderId?: string;
	readonly acpProviderName?: string;
};

/** Normalizes a worker lane name into a short kebab-case identifier. */
export function workerName(text: string): string {
	return (
		text
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 40) || "worker"
	);
}

/** Deduplicates worker names (`worker`, `worker-2`, ...). */
export function namedWorkers(seats: readonly WorkerSeat[]): WorkerSeat[] {
	const taken = new Set<string>();
	return seats.map((seat) => {
		const base = workerName(seat.name);
		let name = base;
		for (let count = 2; taken.has(name); count++) name = `${base}-${count}`;
		taken.add(name);
		return { ...seat, name };
	});
}

/** Maps a UI tool-scope preset to Pi Roam `pi.subagents` `spawn({ tools })` allowlist. */
export function toolsForScope(scope: ToolScope | undefined): readonly string[] | undefined {
	if (scope === "read-only") return ["read"];
	if (scope === "chat-only") return [];
	return undefined;
}

export function swarmMessage(
	job: string,
	seats: readonly WorkerSeat[],
	{ atOnce, planFirst }: { readonly atOnce: number; readonly planFirst: boolean },
): string {
	const resolved = namedWorkers(seats);
	const hasAcpLane = resolved.some((s) => (s.acpProviderId ?? "") !== "");
	const lanes = resolved.map((seat) => {
		const tools = toolsForScope(seat.toolScope);
		const location =
			seat.location?.kind === "folder"
				? { machine: seat.location.location.machine, folder: seat.location.location.folder }
				: seat.location?.kind === "scratch"
					? { machine: seat.location.machine }
					: undefined;
		if ((seat.acpProviderId ?? "") !== "") {
			return {
				lane: seat.name,
				runtime: "acp",
				acpProviderId: seat.acpProviderId,
				acpProviderName: seat.acpProviderName,
				...(seat.lens ? { for: seat.lens } : {}),
				...(location !== undefined ? { location } : {}),
			};
		}
		return {
			lane: seat.name,
			model: seat.model,
			...(seat.lens ? { for: seat.lens } : {}),
			...(seat.context === "fork" ? { context: "fork" } : {}),
			...(tools !== undefined ? { tools } : {}),
			...(location !== undefined ? { location } : {}),
		};
	});

	const acpNote = hasAcpLane
		? '\n- For any lane marked `"runtime": "acp"`, delegate via `tools.yash__acp__session__start` / `prompt` / `status` / `stop` using its `acpProviderId` instead of `pi__subagents__tools__spawn`.'
		: "";

	return `${job}

---

You lead a Swarm on the job above. You plan, hand out focused work, verify results, and report back — I talk only to you while your workers execute in parallel.

- Workers are Pi subagents. Start each with \`tools.pi__subagents__tools__spawn({ name, task, model, context?, location?, tools? })\` using the exact lane configuration below (pass \`model\`, \`context\`, \`location\`, and \`tools\` whenever a lane specifies them):

\`\`\`json
${JSON.stringify(lanes, null, 1)}
\`\`\`${acpNote}

- At most ${atOnce} workers run at the same time. Name each after its part ("api", "tests", "docs"), give it focused handoff context, the files it owns, and the files it must not touch.
- Use \`tools.pi__subagents__tools__update\` if a worker needs a different model, thinking level, or machine mid-flight, and \`tools.pi__subagents__tools__send\` if a review finds issues.
- When a worker finishes, verify its diff and run checks yourself before accepting it.
- ${
		planFirst
			? "First answer with the plan alone: the parts, which lane/model/machine owns each, and how you will verify them. Start no worker until I say go."
			: "Start now: split the job into non-overlapping parts and launch the lanes."
	}
- At the end, summarize what changed, what you verified and how, and anything left open.`;
}
