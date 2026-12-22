import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { namedWorkers, swarmMessage, toolsForScope, type WorkerSeat } from "../brief.ts";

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
		assert.match(message, /yash__acp__session__start/);
	});
});
