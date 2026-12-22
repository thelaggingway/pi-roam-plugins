// The API's JSON as the app's shapes: a trust boundary, so every field is checked and has a fallback.

import { type Json, list, number, record, text } from "../shared/json.ts";
import type {
	Files,
	Lifecycle,
	Logs,
	Machine,
	MachineCost,
	Port,
	Problem,
	Sample,
	Snapshot,
	Usage,
} from "./contract.ts";

function whole(value: unknown): number {
	return Math.round(number(value));
}

function moment(value: unknown): string | null {
	return typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null;
}

const CHANGING = new Set(["creating", "starting", "stopping", "suspending", "resuming", "deleting"]);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function lifecycleOf(json: Json): Lifecycle {
	const state = text(json.state);
	if (state === "error") return "error";
	if (CHANGING.has(state) || typeof json.operationId === "string") return "changing";
	if (state === "running") return "running";
	return state === "suspended" ? "paused" : "stopped";
}

/** A machine; `self`: the id of the one Pi runs on. */
export function machineOf(json: Json, now: number, self: string | undefined): Machine {
	const spec = record(json.spec);
	const labels: Record<string, string> = {};
	for (const [key, value] of Object.entries(record(json.metadata))) labels[key] = String(value);
	const limit = json.maxRunMinutes;
	const id = text(json.id);
	return {
		id,
		name: text(json.name) || id,
		org: text(json.orgId),
		state: text(json.state),
		lifecycle: lifecycleOf(json),
		template: text(record(json.template).id),
		vcpus: whole(spec.vcpus),
		memMiB: whole(spec.memMiB),
		diskGiB: whole(record(json.storage).sizeGiB) || whole(spec.persistentDiskGiB),
		gpu: text(spec.gpuType),
		labels,
		user: text(json.guestUser),
		autoPauseSeconds: typeof json.autoSuspendAfterSeconds === "number" ? whole(json.autoSuspendAfterSeconds) : null,
		maxRunMinutes: typeof limit === "number" && limit > 0 ? whole(limit) : null,
		runningSince: moment(json.runStartedAt),
		createdAt: text(json.createdAt),
		updatedAt: text(json.updatedAt),
		problems: problemsOf(json, now),
		pausable: json.suspendable !== false,
		self: self !== undefined && id === self,
	};
}

/** What the machine's own fields say is wrong, the worst first. */
function problemsOf(json: Json, now: number): Problem[] {
	const found: Problem[] = [];
	const until = (value: unknown) => {
		const at = moment(value);
		return at === null ? undefined : Date.parse(at) - now;
	};
	if (json.state === "error") {
		const error = record(json.lastError);
		const code = text(error.code).replaceAll("_", " ");
		found.push({
			label: code === "" ? "Error" : code[0]!.toUpperCase() + code.slice(1),
			detail: text(error.message) || "It did not start. Its log may say why.",
			severity: 3,
		});
	}
	if (record(json.runtime).hostUnreachable === true)
		found.push({ label: "Not reachable", detail: "Its host does not answer.", severity: 3 });
	const deletes = until(json.deleteAt);
	if (deletes !== undefined && deletes > 0)
		found.push({
			label: `Deletes in ${span(deletes)}`,
			detail: "A deletion is planned.",
			severity: deletes <= HOUR ? 3 : deletes <= DAY ? 2 : 1,
		});
	const killed = record(json.lastOom);
	const killedAt = moment(killed.at);
	if (killedAt !== null && now - Date.parse(killedAt) <= 30 * DAY)
		found.push({
			label: "Out of memory",
			detail: `${text(killed.process) || "A program"} was stopped ${span(now - Date.parse(killedAt))} ago.`,
			severity: now - Date.parse(killedAt) <= 2 * DAY ? 2 : 1,
		});
	const locked = until(json.cooldownUntil);
	if (locked !== undefined && locked > 0)
		found.push({ label: "Cannot start yet", detail: `It can start again in ${span(locked)}.`, severity: 2 });
	if (json.earlyAllowanceEnded === true)
		found.push({
			label: "Cannot start",
			detail: "The workspace has more machines than its plan allows.",
			severity: 2,
		});
	if (json.state === "running" && json.autoSuspendAfterSeconds === 0)
		found.push({ label: "Auto-pause off", detail: "It runs, and costs, until someone stops it.", severity: 1 });
	return found.sort((a, b) => b.severity - a.severity);
}

/** A length of time in its largest unit. */
export function span(ms: number): string {
	const minutes = Math.max(1, Math.round(ms / 60_000));
	if (minutes < 60) return `${minutes} min`;
	const hours = Math.round(minutes / 60);
	return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

/** A published port; a private one's token stays on the server. */
export function portOf(json: Json): Port {
	return {
		machine: text(json.machineId),
		port: whole(json.port),
		name: text(json.name) || text(json.appTitle),
		url: text(json.url) || text(json.address),
		access: text(json.access) || "public",
		protocol: text(json.protocol) || "http",
		createdAt: text(json.createdAt),
	};
}

export function costOf(json: Json): MachineCost {
	const computeUSD = number(json.computeUSD) + number(json.gpuUSD);
	const diskUSD = number(json.diskUSD);
	const egressUSD = number(json.egressUSD);
	return {
		id: text(json.id),
		name: text(json.name) || text(json.id),
		usd: computeUSD + diskUSD + egressUSD,
		computeUSD,
		diskUSD,
		egressUSD,
		runningSeconds: whole(json.runningSeconds),
		deleted: moment(json.deletedAt) !== null,
	};
}

export function sampleOf(json: Json): Sample {
	return {
		at: text(json.timestamp),
		cpuPct: number(json.cpuUsedPct),
		memUsed: number(json.memUsed),
		memTotal: number(json.memTotal),
		diskUsed: number(json.diskUsed),
		diskTotal: number(json.diskTotal),
		netIn: number(json.netInBytesPerSec),
		netOut: number(json.netOutBytesPerSec),
	};
}

export function logsOf(json: Json): Logs {
	return {
		// Terminal colours and cursor moves say nothing in plain text.
		// biome-ignore lint/suspicious/noControlCharactersInRegex: an escape sequence starts with one.
		console: text(json.console).replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, ""),
		truncated: json.consoleTruncated === true,
		operations: list(json.operations).map((operation) => ({
			id: text(operation.id),
			type: text(operation.type),
			state: text(operation.state),
			trigger: text(operation.trigger).replaceAll("_", " "),
			at: text(operation.createdAt),
			error: text(record(operation.error).message),
		})),
	};
}

export function filesOf(json: Json): Files {
	return {
		path: text(json.path),
		kind: json.type === "dir" ? "folder" : json.type === "file" ? "file" : "other",
		entries: list(json.entries)
			.map((entry) => ({
				name: text(entry.name),
				kind: text(entry.type),
				size: number(entry.size),
				modified: text(entry.modTime),
			}))
			.sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || (a.name < b.name ? -1 : 1)),
		content: json.binary === true ? "" : text(json.content),
		binary: json.binary === true,
		truncated: json.truncated === true,
	};
}

export function snapshotOf(json: Json): Snapshot {
	return {
		id: text(json.id),
		name: text(json.name),
		org: text(json.orgId),
		machine: text(json.sourceMachineId),
		template: text(record(json.template).id),
		bytes: number(json.rootSizeBytes) + number(json.dataSizeBytes),
		status: text(json.status),
		error: text(json.error),
		createdAt: text(json.createdAt),
	};
}

export function usageOf(org: string, usage: Json, machines: Json): Usage {
	const cost = record(usage.cost);
	const parts = [
		["vCPU", "vcpuUSD"],
		["Memory", "memUSD"],
		["Disk", "storageUSD"],
		["Traffic", "egressUSD"],
		["GPU", "gpuUSD"],
		["macOS", "macosUSD"],
		["Windows", "windowsUSD"],
		["Extra starts", "extraStartsUSD"],
	] as const;
	return {
		org,
		periodStart: text(cost.periodStart),
		periodEnd: text(cost.periodEnd),
		costUSD: number(cost.costUSD),
		allowanceUSD: number(cost.allowanceUSD),
		remainingUSD: number(cost.remainingUSD),
		parts: parts.map(([label, key]) => ({ label, usd: number(cost[key]) })).filter((part) => part.usd > 0),
		machines: whole(cost.machines) || whole(usage.machines),
		running: whole(cost.running),
		snapshots: whole(cost.snapshots) || whole(usage.snapshots),
		vcpuHours: number(cost.vcpuHours),
		memGiBHours: number(cost.memGiBHours),
		egressGiB: number(cost.egressGiB),
		storedBytes: number(usage.storedBytes),
		costs: list(machines.machines)
			.map(costOf)
			.sort((a, b) => b.usd - a.usd),
	};
}
