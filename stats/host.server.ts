// Lightweight server-only host resource sampler (CPU %, Memory, Disk) using Node.js built-ins only.
// No external commands or background timers: runs strictly on-demand when an owner views the Breakdown pane.

import { readFileSync, statfsSync } from "node:fs";
import os from "node:os";
import type { HostSnapshot } from "./contract.ts";

export type CpuTickTotals = {
	readonly idle: number;
	readonly total: number;
};

/** Sums CPU ticks across all cores from `os.cpus()`. */
export function readCpuTicks(cpus: readonly os.CpuInfo[] = os.cpus()): CpuTickTotals {
	let idle = 0;
	let total = 0;
	for (const cpu of cpus) {
		const t = cpu.times;
		idle += t.idle;
		total += t.user + t.nice + t.sys + t.idle + t.irq;
	}
	return { idle, total };
}

/** Computes CPU utilization percentage (0–100) from two tick snapshots. */
export function cpuPercentDelta(prev: CpuTickTotals, next: CpuTickTotals): number | undefined {
	const dTotal = next.total - prev.total;
	if (dTotal <= 0) return undefined;
	const dIdle = Math.max(0, next.idle - prev.idle);
	const busy = Math.max(0, Math.min(1, 1 - dIdle / dTotal));
	return Math.round(busy * 1000) / 10;
}

/** Parses Linux `/proc/meminfo` (`MemTotal` & `MemAvailable` in kB) so page cache isn't counted as used RAM. */
export function parseMemInfo(raw: string): { readonly usedBytes: number; readonly totalBytes: number } | undefined {
	const totalMatch = /^MemTotal:\s+(\d+)\s+kB$/m.exec(raw);
	const availMatch = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(raw);
	if (totalMatch === null || availMatch === null) return undefined;
	const totalBytes = Number(totalMatch[1]) * 1024;
	const availBytes = Number(availMatch[1]) * 1024;
	if (!Number.isFinite(totalBytes) || totalBytes <= 0 || !Number.isFinite(availBytes)) return undefined;
	const usedBytes = Math.max(0, Math.min(totalBytes, totalBytes - availBytes));
	return { usedBytes, totalBytes };
}

function readMemory(): { readonly usedBytes: number; readonly totalBytes: number } {
	if (process.platform === "linux") {
		try {
			const parsed = parseMemInfo(readFileSync("/proc/meminfo", "utf8"));
			if (parsed !== undefined) return parsed;
		} catch {
			// Fall back to os.totalmem/freemem below.
		}
	}
	const totalBytes = Math.max(0, Math.round(os.totalmem()));
	const freeBytes = Math.max(0, Math.round(os.freemem()));
	return { usedBytes: Math.max(0, totalBytes - freeBytes), totalBytes };
}

function readDisk(mountPath = "/"): { readonly usedBytes: number; readonly totalBytes: number } {
	try {
		const stats = statfsSync(mountPath);
		const bsize = Number(stats.bsize);
		const blocks = Number(stats.blocks);
		const bavail = Number(stats.bavail);
		const totalBytes = Math.max(0, Math.round(bsize * blocks));
		const availBytes = Math.max(0, Math.round(bsize * bavail));
		return { usedBytes: Math.max(0, Math.min(totalBytes, totalBytes - availBytes)), totalBytes };
	} catch {
		return { usedBytes: 0, totalBytes: 0 };
	}
}

export function createHostSampler(mountPath = "/"): () => HostSnapshot {
	let lastTicks: CpuTickTotals | undefined;
	return () => {
		const cpus = os.cpus();
		const cores = Math.max(1, cpus.length);
		const load1 = Math.max(0, Math.round((os.loadavg()[0] ?? 0) * 100) / 100);
		const nowTicks = readCpuTicks(cpus);
		const delta = lastTicks === undefined ? undefined : cpuPercentDelta(lastTicks, nowTicks);
		lastTicks = nowTicks;
		const cpuPercent = delta ?? Math.min(100, Math.round((load1 / cores) * 1000) / 10);
		const mem = readMemory();
		const disk = readDisk(mountPath);
		return {
			cpuPercent,
			cpuCores: cores,
			load1,
			memUsedBytes: mem.usedBytes,
			memTotalBytes: mem.totalBytes,
			diskUsedBytes: disk.usedBytes,
			diskTotalBytes: disk.totalBytes,
		};
	};
}
