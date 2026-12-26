import {
	type Caller,
	type Ctx,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	type MachineKeep,
	machineAnswer,
	machineAvailable,
	reachMachine,
	reconnectMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { InstaboxAccess, requireOwner, requireOwnerOrExclusiveOwnerAgent } from "./access.ts";
import type { InstaboxMachineId } from "./contract.ts";
import { SHARED_MULTI_SESSION } from "./own.ts";
import { InstaboxStore } from "./store.ts";

function folder(path: string): string {
	const cleaned = path.replace(/\/+$/, "");
	if (
		!cleaned.startsWith("/") ||
		/\p{Cc}/u.test(cleaned) ||
		cleaned
			.split("/")
			.slice(1)
			.some((part) => !part || part === "." || part === ".." || part === ".git")
	)
		throw invalid("args", "Expected an absolute folder on the VM without traversal.");
	return cleaned;
}

/** Only explicit launches reach here. Never take a shell command, branch or checkout destination from the caller. */
export async function prepareThread(
	ctx: Ctx<PiRoamPrincipal>,
	keep: MachineKeep | undefined,
	caller: Caller,
	workspace: WorkspaceId,
	machine: InstaboxMachineId,
	input: { shared: boolean; repo: string },
): Promise<string> {
	if (!keep) throw invalid("args", "Machine connector unavailable.");
	const things = await ctx.get(Things, {});
	const store = await ctx.get(InstaboxStore, {});
	const access = await ctx.get(InstaboxAccess, {});
	const check = async () => {
		if (caller.kind === "agent" && input.shared && caller.session === workspace)
			await requireOwnerOrExclusiveOwnerAgent(caller, ctx);
		else await requireOwner(caller, ctx);
		const answer = await machineAnswer(things, workspace, machine, caller, ctx);
		if (!machineAvailable(caller, answer) || (caller.kind === "person" && !answer?.ticks.includes("manage")))
			throw forbidden("InstaBox launch access denied.");
		const row = await store.getMachine({ thing: machine }, ctx);
		if (
			!row ||
			row.orphaned ||
			!row.cloudMachineId ||
			row.settledAt ||
			!["idle", "unverified"].includes(row.cleanupStatus) ||
			!["suspended", "stopped", "running"].includes(row.cloudState)
		)
			throw invalid("args", "InstaBox VM unavailable. Inspect its state in Fleet.");
		if (row.boundSessionId !== (input.shared ? SHARED_MULTI_SESSION : ""))
			throw invalid("args", "VM binding changed or incompatible with this placement.");
		return row;
	};
	const initial = await check();
	const root = folder(initial.workspaceDir);
	if (!input.shared && input.repo !== "") throw invalid("args", "Dedicated VMs use their configured folder.");
	const repo = input.shared ? folder(input.repo || root) : root;
	if (repo !== root && !repo.startsWith(`${root}/`))
		throw invalid("args", `Select a repository under ${root} on the VM.`);
	const verify = async () => {
		const current = await check();
		if (
			current.cloudMachineId !== initial.cloudMachineId ||
			current.workspaceDir !== initial.workspaceDir ||
			current.cloudState !== "running"
		)
			throw invalid("args", "VM changed during launch. Inspect Fleet.");
	};
	// A VM may have auto-suspended since the dashboard last observed it. Never trust cached running state.
	await access.refresh({ machine }, ctx);
	if ((await check()).cloudState !== "running") {
		await access.wake({ machine, ifSleeping: true }, ctx);
		await reconnectMachine(machine, ctx);
	}
	await verify();
	const host = await reachMachine(things, keep, workspace, machine, ctx);
	if (!host) throw invalid("args", "InstaBox connection unavailable.");
	await verify();
	if (!input.shared) return root;
	// Git otherwise walks up from a mistyped subdirectory and creates a nested checkout inside the project.
	let prefix = "";
	const probe = await host.env.exec(
		["git", "rev-parse", "--show-prefix"],
		{
			cwd: repo,
			onOutput: (chunk) => {
				prefix += chunk;
			},
		},
		ctx,
	);
	if (!probe.ok || probe.value.exitCode !== 0 || prefix.trim() !== "")
		throw invalid("args", `Select the root of a Git checkout on this VM. Check ${repo} before retrying.`);
	await verify();
	const key = uuidv7();
	const destination = `${repo}-pi-${key}`;
	const result = await host.env.exec(
		["git", "-c", "core.hooksPath=/dev/null", "worktree", "add", "-b", `pi/${key}`, destination, "HEAD"],
		{ cwd: repo, onOutput: () => {} },
		ctx,
	);
	if (!result.ok || result.value.exitCode !== 0)
		throw invalid(
			"args",
			`Cannot create a worktree. Check that ${repo} on the VM contains a Git repository with a commit and a writable parent. Inspect Fleet before retrying.`,
		);
	await verify();
	return destination;
}
