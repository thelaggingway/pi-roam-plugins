import assert from "node:assert/strict";
import { test } from "node:test";
import { Workspace } from "@earendil-works/pi-roam/v1";
import { readPi, renamePi } from "../history-pi.server.ts";

const text = (text: string) => ({ type: "text", text });
function ask(id: number, request: string, person = "owner") {
	return {
		id,
		kind: "pi.harness.input",
		data: { author: { kind: "person", person }, mentions: [{ blocks: 1 }], chat: { messages: 1 } },
		model: [{ role: "user", content: [text("sender"), text("chat"), text(request), text("expanded")] }],
	};
}
function answer(id: number, reply: string, stopReason = "stop") {
	return {
		id,
		kind: "pi.assistant",
		model: [{ role: "assistant", stopReason, content: [{ type: "thinking", thinking: "secret" }, text(reply)] }],
	};
}
function mock<T extends { id: number }>(items: T[], kind = "person") {
	const state = { name: "Before", present: true, released: 0 };
	const release = () => state.released++;
	const root = {
		principal: { kind, person: "owner" },
		get: async (contract: unknown) =>
			contract === Workspace
				? {
						info: { value: state },
						setName: async ({ name }: { name: string }) => {
							state.name = name;
						},
						release,
					}
				: {
						entries: async ({ minEntry }: { minEntry: number }) => {
							const rest = items.filter((e) => e.id >= minEntry);
							return { items: rest.slice(0, 2), more: rest.length > 2 };
						},
						release,
					},
	} as unknown as Parameters<typeof readPi>[0];
	return { state, root };
}
test("owner seed and latest final reply across history pages exclude envelopes, mentions, thinking and tools", async () => {
	const { state, root } = mock([
		ask(1, "First   question"),
		answer(2, "earlier"),
		ask(4, "Last"),
		answer(5, "draft", "toolUse"),
		{ id: 6, kind: "pi.tool-result", data: { said: "secret" } },
		answer(7, "Final"),
	]);
	assert.deepEqual(await readPi(root, "id"), {
		name: "Before",
		seed: "First question",
		turns: 2,
		revision: "7",
		answerId: 7,
		labelContext: "Title: Before\nOpening Q: First question\nA: earlier\nLatest Q: Last\nA: Final",
		excerpt: "Request: Last\nReply: Final",
	});
	assert.equal(state.released, 2);
});
test("bounded excerpt; never pair a pending or foreign request with a previous reply", async () => {
	const { root } = mock([ask(1, "x".repeat(3000)), answer(2, "y".repeat(3000))]);
	const { excerpt } = await readPi(root, "id");
	assert.ok(excerpt.length <= 2000 && excerpt.endsWith("y".repeat(800)));
	const prior = [ask(1, "old"), answer(2, "old")];
	for (const unfinished of [[ask(3, "pending")], [ask(3, "failed"), answer(4, "error", "error")]]) {
		assert.equal((await readPi(mock([...prior, ...unfinished]).root, "id")).excerpt, "Request: old\nReply: old");
	}
	assert.equal(
		(await readPi(mock([...prior, ask(3, "foreign", "other"), answer(4, "private")]).root, "id")).excerpt,
		"",
	);
});
test("reject service principals and preserve manual renames", async () => {
	const service = mock([], "server");
	await assert.rejects(readPi(service.root, "id"));
	await assert.rejects(renamePi(service.root, "id", "Before", "After"));
	const { state, root } = mock([]);
	assert.equal(await renamePi(root, "id", "Stale", "After"), false);
	assert.equal(state.name, "Before");
	assert.equal(await renamePi(root, "id", "Before", "After"), true);
	assert.equal(state.name, "After");
	assert.equal(state.released, 2);
});

test("samples earlier completed work while bounding and redacting the title, opening and latest exchanges", async () => {
	const items = Array.from({ length: 155 }, (_, i) => [
		ask(2 * i + 1, `turn ${i} Bearer abcdefgh123456 ${"x".repeat(500)}`),
		answer(2 * i + 2, `result ${i} ${"y".repeat(600)}`),
	]).flat();
	const { labelContext } = await readPi(mock(items).root, "id");
	assert.ok(labelContext.length <= 2000);
	assert.match(labelContext, /Opening Q: turn 0/);
	assert.equal(labelContext.match(/Earlier Q:/g)?.length, 2);
	assert.match(labelContext, /Latest Q: turn 154.*\nA: result 154/);
	assert.doesNotMatch(labelContext, /abcdefgh|expanded|secret/);
});
