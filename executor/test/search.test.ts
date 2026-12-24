import assert from "node:assert/strict";
import { it } from "node:test";
import { searchExecutor } from "../search.ts";

const notion = 'tools.notion.mcp["notion-search"]';
const memory = "tools.workspace.recall";
const signature =
	'(input: ({ accountId: "acc_123-ab", input: { /** help */ query: string, query_type?: "internal" | "user", } })): Promise<unknown>';
function completed(path: string, value: unknown) {
	return { status: "completed", execution: { ok: true, value: { ok: true, path, value } } };
}
function mock(...replies: unknown[]) {
	const calls: Parameters<Parameters<typeof searchExecutor>[2]>[0][] = [];
	const run: Parameters<typeof searchExecutor>[2] = async (request) => {
		calls.push(request);
		return { stdout: JSON.stringify(replies.shift()), stderr: "", exitCode: 0 };
	};
	return { calls, run };
}
it("only discovers tools, deduplicating, bounding and suppressing credentials", async () => {
	const { calls, run } = mock({
		items: [
			{ path: notion, description: "Bearer private" },
			{ path: "bad" },
			{ path: notion },
			...Array.from({ length: 60 }, (_, i) => ({ path: `tools.test.${i}` })),
		],
	});
	const { report } = await searchExecutor("tools", "search", run);
	assert.equal(report.items.length, 30);
	assert.equal(report.items[0]?.text, notion);
	assert.doesNotMatch(JSON.stringify(report), /private/);
	assert.deepEqual(calls, [{ subcommand: "search", args: ["--limit", "30", "search"] }]);
});
it("never runs for empty, oversized, flag-like or credential queries", async () => {
	const { run, calls } = mock();
	for (const q of ["  ", "--help", "a".repeat(201), "Bearer private"]) await searchExecutor("tools", q, run);
	assert.equal(calls.length, 0);
});
it("discovers and validates workspace recall and returns only metadata", async () => {
	const { calls, run } = mock(
		{ items: [{ path: memory }] },
		{
			items: [
				{ path: memory, signature: "(input: { text?: string | null, limit?: number | null, }): Promise<unknown>" },
			],
		},
		completed(memory, [{ id: "id-1", title: "Example", kind: "note", excerpt: "private" }]),
	);
	const { report } = await searchExecutor("memory", "example", run);
	assert.deepEqual(
		calls.map((c) => c.subcommand),
		["search", "describe", "call"],
	);
	assert.deepEqual(calls[2], {
		subcommand: "call",
		args: [memory, "--input-file", "-"],
		stdin: JSON.stringify({ text: "example", limit: 12 }),
	});
	assert.equal(report.items[0]?.label, "Example");
	assert.doesNotMatch(JSON.stringify(report), /private/);
});
it("uses the unique described account, never trusting result URLs or highlights", async () => {
	const id = "00000000-0000-0000-0000-000000000000";
	const { calls, run } = mock(
		{ items: Array(47).fill({ path: "other" }), next: { offset: 47 } },
		{ items: [{ path: notion }] },
		{ items: [{ path: notion, signature }] },
		completed(notion, {
			structuredContent: {
				results: [
					{ type: "page", title: "Example", id, url: "https://private.test", highlight: "private" },
					{ type: "user", title: "private", id },
				],
			},
		}),
	);
	const { report } = await searchExecutor("notion", "example", run);
	assert.deepEqual(calls[0]?.args, ["--namespace", "notion", "--limit", "100"]);
	assert.deepEqual(calls[1]?.args?.slice(-2), ["--offset", "47"]);
	assert.deepEqual(calls[3], {
		subcommand: "call",
		args: [notion, "--input-file", "-"],
		stdin: JSON.stringify({ accountId: "acc_123-ab", input: { query: "example" } }),
	});
	assert.match(report.items[0]?.text ?? "", /www\.notion\.so/);
	assert.doesNotMatch(JSON.stringify(report), /private|acc_/);
});
it("stops before invocation for ambiguous or incompatible schemas", async () => {
	for (const bad of [
		signature.replace("query:", "wrong:"),
		signature.replace("input: {", 'accountId: "acc_2", input: {'),
		signature.replace('"acc_123-ab"', '"acc_a" | "acc_b"'),
		"",
	]) {
		const { run, calls } = mock({ items: [{ path: notion }] }, { items: [{ path: notion, signature: bad }] });
		await searchExecutor("notion", "example", run);
		assert.equal(calls.length, 2);
	}
	const { run, calls } = mock({ items: [{ path: "tools.workspace.update" }] });
	await searchExecutor("memory", "example", run);
	assert.equal(calls.length, 1);
});
it("never retries approval or exposes raw responses", async () => {
	for (const response of [
		{ status: "pending_approval" },
		{ execution: { error: { approvalUrl: "private" } } },
		{ requestId: "private" },
	]) {
		const { calls, run } = mock({ items: [{ path: notion }] }, { items: [{ path: notion, signature }] }, response);
		const result = await searchExecutor("notion", "example", run);
		assert.equal(result.paused, true);
		assert.doesNotMatch(JSON.stringify(result), /private/);
		assert.equal(calls.length, 3);
	}
});
