// Check the hook's real arguments. Counting server holds would miss unnecessary reads on a shared reference.
import assert from "node:assert/strict";
import { it } from "node:test";
import { type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ResponseRow } from "../contract.ts";

it("Stats drops streaming view and catalog reads independently, for the selected conversation only", async (t) => {
	const session = uuidv7() as SessionId;
	const calls: unknown[] = [];
	const loading = { kind: "loading" };
	const compact = () => {};
	let agentReads: string[] = [];
	function mockWeb(path: string, exports: object) {
		const options = { cache: true, exports };
		t.mock.module(`@earendil-works/pi-roam/v1/web${path}`, options);
	}
	mockWeb("", {
		useHeld: (type: unknown, params: unknown, read: unknown) => {
			if (type !== AgentConversation || params === undefined) return loading;
			calls.push(["feed", params, read]);
			return { kind: "ready", held: { data: {}, can: { configure: { compact } } } };
		},
	});
	mockWeb("/providers", {
		useSessionModels: (workspace: unknown, agents: unknown) => {
			if (workspace !== undefined) calls.push(["catalog", workspace, agents]);
			return loading;
		},
	});
	mockWeb("/sessions", {
		useSessionAgent: (id: unknown, read: unknown) => {
			calls.push(["agent", id, read]);
			const data = {
				get settings() {
					agentReads.push("settings");
					return { rows: [{ conversation: "helper", model: { provider: "test", model: "other" } }] };
				},
				get model() {
					agentReads.push("model");
					return null;
				},
			};
			return { kind: "ready", held: { data, can: {} } };
		},
	});
	const { useContextUsage } = await import("../use-context.ts");
	const recorded = { conversation: "main", contextWindow: 200000, model: "sample" } as ResponseRow;
	function probe(rows: readonly ResponseRow[] | undefined, conversation = "main") {
		calls.length = 0;
		agentReads = [];
		function Probe() {
			const result = useContextUsage(session, conversation, rows);
			assert.equal(result.compactMethod, rows === undefined ? undefined : compact);
			return null;
		}
		renderToStaticMarkup(createElement(Probe));
		// Pi tracks property access. Even a conversation-specific choice must handle every requested field.
		assert.deepEqual(agentReads, (calls[0] as unknown[])[2]);
		return calls;
	}
	const settings = ["agent", session, ["settings"]];
	const model = ["agent", session, ["settings", "model"]];
	const catalog = ["catalog", session, "own"];
	const controls = ["feed", { session, conversation: "main" }, []];
	assert.deepEqual(probe(undefined), [settings]);
	assert.deepEqual(probe([recorded], "helper"), [
		model,
		catalog,
		["feed", { session, conversation: "helper" }, ["view"]],
	]);
	assert.deepEqual(probe([{ ...recorded, contextWindow: 0 }]), [model, catalog, controls]);
	assert.deepEqual(probe([recorded]), [settings, controls]);
});
