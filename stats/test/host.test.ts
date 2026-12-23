import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatBytes } from "../format.ts";
import { cpuPercentDelta, createHostSampler, parseMemInfo } from "../host.server.ts";

describe("host system resource monitor", () => {
	it("computes CPU utilization deltas and clamps safely", () => {
		assert.equal(cpuPercentDelta({ idle: 100, total: 200 }, { idle: 190, total: 300 }), 10);
		assert.equal(cpuPercentDelta({ idle: 100, total: 200 }, { idle: 100, total: 300 }), 100);
		assert.equal(cpuPercentDelta({ idle: 100, total: 200 }, { idle: 100, total: 200 }), undefined);
	});

	it("parses Linux /proc/meminfo using MemAvailable so page cache is excluded", () => {
		const raw = ["MemTotal:       32296140 kB", "MemFree:         2000000 kB", "MemAvailable:   22732800 kB"].join(
			"\n",
		);
		const parsed = parseMemInfo(raw);
		assert.ok(parsed !== undefined);
		assert.equal(parsed.totalBytes, 32296140 * 1024);
		assert.equal(parsed.usedBytes, (32296140 - 22732800) * 1024);
		assert.equal(parseMemInfo("MemTotal: 100 kB\n"), undefined);
	});

	it("formats compact byte values cleanly", () => {
		assert.equal(formatBytes(0), "0 B");
		assert.equal(formatBytes(512 * 1024 * 1024), "512 MB");
		assert.equal(formatBytes(9.12 * 1024 ** 3), "9.12 GB");
		assert.equal(formatBytes(30.8 * 1024 ** 3), "30.8 GB");
		assert.equal(formatBytes(127 * 1024 ** 3), "127 GB");
	});

	it("samples live host CPU, memory, and disk without spawning external commands", () => {
		const sample = createHostSampler();
		const first = sample();
		const second = sample();
		for (const snap of [first, second]) {
			assert.ok(snap.cpuPercent >= 0 && snap.cpuPercent <= 100);
			assert.ok(snap.cpuCores >= 1);
			assert.ok(snap.memTotalBytes > 0);
			assert.ok(snap.memUsedBytes <= snap.memTotalBytes);
			assert.ok(snap.diskTotalBytes > 0);
			assert.ok(snap.diskUsedBytes <= snap.diskTotalBytes);
		}
	});
});
