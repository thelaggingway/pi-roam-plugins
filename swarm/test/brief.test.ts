import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { namedWorkers, swarmMessage, swarmVmName, toolsForScope, type WorkerSeat } from "../brief.ts";

const model = { provider: "p", model: "m", thinking: "high" } as unknown as ModelChoice;
const seat = (name: string, more: Partial<WorkerSeat> = {}): WorkerSeat => ({
	name,
	model,
	lens: "",
	...more,
});

describe("swarm brief generation", () => {
	it("deduplicates worker lane names cleanly", () => {
		assert.deepEqual(
			namedWorkers([seat("Builder"), seat("builder"), seat("!")]).map(({ name }) => name),
			["builder", "builder-2", "worker"],
		);
	});

	it("maps tool scopes to Pi Roam spawn allowlists", () => {
		assert.equal(toolsForScope("all"), undefined);
		assert.deepEqual(toolsForScope("read-only"), ["read"]);
		assert.deepEqual(toolsForScope("chat-only"), []);
	});

	it("emits granular model, thinking, location, tools, fork context, and ACP lanes", () => {
		const message = swarmMessage(
			"Refactor billing",
			[
				seat("api", {
					lens: "routes",
					toolScope: "all",
					context: "fork",
					location: {
						kind: "folder",
						location: { machine: "vm-1" as MachineId, folder: "/repo" as never },
					},
				}),
				seat("audit", { lens: "security", toolScope: "read-only" }),
				seat("vibe-lane", { lens: "docs", acpProviderId: "acp-1", acpProviderName: "Mistral Vibe" }),
			],
			{ atOnce: 3, planFirst: true },
		);
		assert.match(message, /At most 3 workers/);
		assert.match(message, /Start no worker until I say go/);
		assert.match(message, /"thinking": "high"/);
		assert.match(message, /"context": "fork"/);
		assert.match(message, /"folder": "\/repo"/);
		assert.match(message, /"tools": \[\s*"read"\s*\]/);
		assert.match(message, /"runtime": "acp"/);
		assert.match(message, /acp__session__start/);
	});

	it("emits Shared Box + parallel git worktrees and ACP Brains-on-Host / Hands-in-InstaBox instructions", () => {
		assert.match(swarmVmName("Build Payment Engine", 1_700_000_000_000), /^swarm-build-payment-engine-[a-z0-9]{4}$/);

		const message = swarmMessage(
			"Build payment engine",
			[
				seat("api", { lens: "endpoints", toolScope: "all" }),
				seat("antigravity-worker", {
					lens: "ui",
					acpProviderId: "acp-ag-1",
					acpProviderName: "Antigravity",
					acpHands: { mode: "shared-swarm-vm" },
				}),
				seat("vibe-worker", {
					lens: "tests",
					acpProviderId: "acp-vibe-1",
					acpProviderName: "Mistral Vibe",
					acpHands: {
						mode: "instabox-vm",
						machineThingId: "thing-vm-2",
						machineName: "qa-box",
						cloudMachineId: "m_qa123",
						workspaceDir: "/data/workspace",
					},
				}),
				seat("ephemeral-acp", {
					lens: "bench",
					acpProviderId: "acp-vibe-2",
					acpProviderName: "Mistral Vibe",
					acpHands: { mode: "provision-on-demand", vcpus: 8, memMiB: 16384, specLabel: "Large (8 vCPU · 16 GB)" },
				}),
			],
			{
				atOnce: 4,
				planFirst: false,
				sharedBox: {
					enabled: true,
					machineThingId: "thing-big-1",
					machineName: "swarm-big-16g",
					cloudMachineId: "m_big16g",
					workspaceDir: "/data/workspace/app",
					specLabel: "Large (8 vCPU · 16 GB)",
					isInstabox: true,
				},
			},
		);

		assert.match(message, /Shared box \+ parallel git worktrees/);
		assert.match(message, /swarm-big-16g/);
		assert.match(message, /m_big16g/);
		assert.match(message, /"sharedBox": true/);
		assert.match(message, /"worktree": true/);
		assert.match(message, /git worktree add/);
		assert.match(message, /ACP Brains on Host, Hands in InstaBox VM/);
		assert.match(message, /"mode": "brains-on-host-hands-in-instabox"/);
		assert.match(message, /"target": "shared-swarm-vm"/);
		assert.match(message, /"target": "instabox-vm"/);
		assert.match(message, /"cloudMachineId": "m_qa123"/);
		assert.match(message, /"target": "provision-on-demand"/);
		assert.match(message, /"memMiB": 16384/);
	});

	it("ignores shared-swarm-vm ACP target if sharedBox is disabled", () => {
		const message = swarmMessage(
			"Quick audit",
			[
				seat("vibe", {
					acpProviderId: "acp-1",
					acpProviderName: "Mistral Vibe",
					acpHands: { mode: "shared-swarm-vm" },
				}),
			],
			{ atOnce: 2, planFirst: true, sharedBox: { enabled: false } },
		);
		assert.doesNotMatch(message, /brains-on-host-hands-in-instabox/);
		assert.doesNotMatch(message, /Shared box \+ parallel git worktrees/);
	});
});
