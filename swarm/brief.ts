// Spaces-inspired Swarm brief builder: one Lead orchestrator spawns parallel subagent workers with granular
// per-worker model + thinking, optional machine/folder override, tool scope (all / read-only / chat-only),
// context mode (fresh vs fork), optional Shared Box + parallel git worktrees, and optional ACP worker lanes
// with "Brains on Host, Hands in InstaBox VM" execution targeting.

import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { LocationChoice } from "@earendil-works/pi-roam/v1/sessions";

export type ToolScope = "all" | "read-only" | "chat-only";
export type ContextMode = "fresh" | "fork";

/** Where an ACP worker's hands (file edits, builds, tests) execute while its brains/credentials stay on the host. */
export type AcpHandsTarget =
	| { readonly mode: "local" }
	| { readonly mode: "shared-swarm-vm" }
	| {
			readonly mode: "instabox-vm";
			readonly machineThingId: string;
			readonly machineName: string;
			readonly cloudMachineId?: string;
			readonly workspaceDir?: string;
	  }
	| {
			readonly mode: "provision-on-demand";
			readonly specLabel?: string;
			readonly vcpus?: number;
			readonly memMiB?: number;
	  };

/** Shared-machine parallel git worktree plan for a Swarm run (e.g. one 16 GB InstaBox VM shared by all lanes). */
export type SharedBoxPlan = {
	readonly enabled: boolean;
	readonly machineThingId?: string;
	readonly machineName?: string;
	readonly cloudMachineId?: string;
	readonly workspaceDir?: string;
	readonly specLabel?: string;
	readonly isInstabox?: boolean;
};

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
	/** Optional Brains-on-Host / Hands-in-InstaBox execution target for ACP lanes. */
	readonly acpHands?: AcpHandsTarget;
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

/** Builds a clean, short InstaBox machine name for a freshly provisioned Swarm box. */
export function swarmVmName(title: string, now = Date.now()): string {
	const slug = workerName(title).slice(0, 20) || "swarm";
	const suffix = Math.floor(now / 1000)
		.toString(36)
		.slice(-4);
	return `swarm-${slug}-${suffix}`;
}

export function swarmMessage(
	job: string,
	seats: readonly WorkerSeat[],
	{
		atOnce,
		planFirst,
		sharedBox,
	}: {
		readonly atOnce: number;
		readonly planFirst: boolean;
		readonly sharedBox?: SharedBoxPlan;
	},
): string {
	const resolved = namedWorkers(seats);
	const useSharedWorktrees = sharedBox?.enabled === true;
	const hasAcpLane = resolved.some((s) => (s.acpProviderId ?? "") !== "");

	let hasAcpHandsVm = false;
	const lanes = resolved.map((seat) => {
		const tools = toolsForScope(seat.toolScope);
		const location =
			seat.location?.kind === "folder"
				? { machine: seat.location.location.machine, folder: seat.location.location.folder }
				: seat.location?.kind === "scratch"
					? { machine: seat.location.machine }
					: undefined;
		if ((seat.acpProviderId ?? "") !== "") {
			const hands = seat.acpHands;
			let execution: Record<string, unknown> | undefined;
			if (hands?.mode === "shared-swarm-vm" && useSharedWorktrees) {
				hasAcpHandsVm = true;
				execution = {
					mode: "brains-on-host-hands-in-instabox",
					target: "shared-swarm-vm",
					...(sharedBox?.machineThingId ? { machineThingId: sharedBox.machineThingId } : {}),
					...(sharedBox?.machineName ? { machineName: sharedBox.machineName } : {}),
					...(sharedBox?.cloudMachineId ? { cloudMachineId: sharedBox.cloudMachineId } : {}),
					...(sharedBox?.workspaceDir ? { workspaceDir: sharedBox.workspaceDir } : {}),
					worktree: true,
				};
			} else if (hands?.mode === "instabox-vm") {
				hasAcpHandsVm = true;
				execution = {
					mode: "brains-on-host-hands-in-instabox",
					target: "instabox-vm",
					machineThingId: hands.machineThingId,
					machineName: hands.machineName,
					...(hands.cloudMachineId ? { cloudMachineId: hands.cloudMachineId } : {}),
					...(hands.workspaceDir ? { workspaceDir: hands.workspaceDir } : {}),
					...(useSharedWorktrees && sharedBox?.machineThingId === hands.machineThingId ? { worktree: true } : {}),
				};
			} else if (hands?.mode === "provision-on-demand") {
				hasAcpHandsVm = true;
				execution = {
					mode: "brains-on-host-hands-in-instabox",
					target: "provision-on-demand",
					...(hands.vcpus !== undefined ? { vcpus: hands.vcpus } : {}),
					...(hands.memMiB !== undefined ? { memMiB: hands.memMiB } : {}),
					...(hands.specLabel ? { spec: hands.specLabel } : {}),
				};
			}
			return {
				lane: seat.name,
				runtime: "acp",
				acpProviderId: seat.acpProviderId,
				acpProviderName: seat.acpProviderName,
				...(seat.lens ? { for: seat.lens } : {}),
				...(execution !== undefined ? { execution } : {}),
			};
		}
		return {
			lane: seat.name,
			model: seat.model,
			...(seat.lens ? { for: seat.lens } : {}),
			...(seat.context === "fork" ? { context: "fork" } : {}),
			...(tools !== undefined ? { tools } : {}),
			...(location !== undefined ? { location } : {}),
			...(useSharedWorktrees && location === undefined ? { sharedBox: true, worktree: true } : {}),
		};
	});

	const sharedBoxSummaryParts = [
		sharedBox?.machineName ? `box \`${sharedBox.machineName}\`` : undefined,
		sharedBox?.cloudMachineId ? `cloud ID \`${sharedBox.cloudMachineId}\`` : undefined,
		sharedBox?.specLabel ? `(${sharedBox.specLabel})` : undefined,
		sharedBox?.workspaceDir ? `workspace \`${sharedBox.workspaceDir}\`` : undefined,
	].filter(Boolean);

	const sharedBoxNote = useSharedWorktrees
		? `\n- **Shared box + parallel git worktrees:** All lanes marked \`"worktree": true\` share ONE machine${
				sharedBoxSummaryParts.length > 0 ? ` — ${sharedBoxSummaryParts.join(" ")}` : ""
			} — instead of provisioning separate machines. Before spawning workers:
  1. Resolve the repo root (\`git rev-parse --show-toplevel\`) on the shared machine.
  2. Create one isolated branch and git worktree per lane (e.g. \`git worktree add -b swarm/<lane> ../.worktrees/<lane> HEAD\`) so parallel edits, builds, and tests never collide on the git index or working tree.
  3. Spawn each Pi subagent with \`location: { machine: <sharedMachine>, folder: <laneWorktreePath> }\`.
  4. After verifying each lane's diff and tests, integrate clean commits back into the base branch and clean up temporary worktrees (\`git worktree remove\`).`
		: "";

	const acpNote = hasAcpLane
		? '\n- For any lane marked `"runtime": "acp"`, delegate via `tools.acp__session__start` / `prompt` / `status` / `stop` using its `acpProviderId` instead of `pi__subagents__tools__spawn`.'
		: "";

	const acpHandsNote = hasAcpHandsVm
		? `\n- **ACP Brains on Host, Hands in InstaBox VM:** For any ACP lane with \`"execution.mode": "brains-on-host-hands-in-instabox"\`:
  - Keep the ACP agent (**Brains**) strictly on **This device** (where local OAuth/CLI credentials live — never copy ACP credentials into the VM). Start it on a local host folder via \`tools.acp__session__start\`.
  - Direct its **Hands** to the specified InstaBox VM (\`cloudMachineId\` / \`machineName\`, or \`instabox create\` if \`"target": "provision-on-demand"\`) via the host's signed-in \`instabox\` CLI (\`instabox exec <vm> -- ...\`, \`instabox ssh <vm>\`, \`instabox cp\`).
  - If \`"worktree": true\`, create that lane's git worktree on the shared InstaBox VM first and pass the exact VM identifier and worktree path in the ACP prompt so it runs all edits, builds, and tests inside its worktree on the VM without touching host files.`
		: "";

	return `${job}

---

You lead a Swarm on the job above. You plan, hand out focused work, verify results, and report back — I talk only to you while your workers execute in parallel.

- Workers are Pi subagents. Start each with \`tools.pi__subagents__tools__spawn({ name, task, model, context?, location?, tools? })\` using the exact lane configuration below (pass \`model\`, \`context\`, \`location\`, and \`tools\` whenever a lane specifies them):

\`\`\`json
${JSON.stringify(lanes, null, 1)}
\`\`\`${sharedBoxNote}${acpNote}${acpHandsNote}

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
