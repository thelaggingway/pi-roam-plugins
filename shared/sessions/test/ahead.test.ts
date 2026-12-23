import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type SessionId, uuidv7, Workspace } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { AgentConversation, ConversationChoice, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { prepareSession } from "../ahead.ts";
import type { Session } from "../sessions.ts";

const id = uuidv7() as SessionId;
const activity = [Workspace.name, { workspace: id }, ["activity"]];
function held(row?: Pick<Session["row"], "summary">, helper?: ConversationKey) {
	const calls: unknown[] = [];
	prepareSession((type, params, read) => calls.push([type.name, params, read]), id, row, helper);
	return calls;
}
describe("session navigation", () => {
	it("warms the main conversation from the row alongside the workspace, choice and models", () => {
		const row = { summary: { main: "alternate" } };
		assert.deepEqual(held(row), [
			activity,
			[AgentConversation.name, { session: id, conversation: "alternate" }, []],
			[ConversationChoice.name, { session: id, conversation: "alternate" }, []],
			[SessionModels.name, { workspace: id, agents: "own" }, ["listed", "complete"]],
		]);
	});
	it("warms the current main on A → B → A even if A switched trees while away", () => {
		const other = uuidv7() as SessionId;
		for (const [session, main] of [
			[id, "first"],
			[other, "second"],
			[id, "fork"],
		] as const) {
			const actual: unknown[] = [];
			prepareSession((type, params) => actual.push([type.name, params]), session, { summary: { main } });
			assert.deepEqual(actual.slice(1, 3), [
				[AgentConversation.name, { session, conversation: main }],
				[ConversationChoice.name, { session, conversation: main }],
			]);
		}
	});
	it("uses root before a first summary and an explicit helper over main", () => {
		const row = { summary: null };
		assert.deepEqual(held(row)[1], [AgentConversation.name, { session: id, conversation: ROOT_MAIN }, []]);
		assert.deepEqual(held(row, "helper" as ConversationKey)[1], [
			AgentConversation.name,
			{ session: id, conversation: "helper" },
			[],
		]);
	});
	it("does not guess the main conversation of a session outside the loaded window", () => {
		assert.deepEqual(held(), [activity]);
	});
});
