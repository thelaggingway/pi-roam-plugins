import assert from "node:assert/strict";
import { test } from "node:test";
import type { AcpTranscriptItem } from "../contract.ts";
import { excerpt } from "../operator.ts";

test("handoff review includes only bounded conversational text and scrubs GitHub tokens", () => {
	const base: AcpTranscriptItem = {
		id: "1",
		role: "assistant",
		createdAt: 1,
		updatedAt: 1,
		text: "response",
		status: "done",
		error: "",
		thought: "private",
		tools: [
			{
				kind: "read",
				title: "hidden",
				output: "private output",
				input: "private input",
				diffs: [],
				id: "t",
				status: "completed",
			},
		],
	};
	const result = excerpt([
		{ ...base, role: "system", text: "system-only" },
		{ ...base, status: "streaming", text: "unfinished" },
		{ ...base, role: "user", text: `GitHub github_pat_${"a".repeat(40)}` },
		base,
		{ ...base, text: "q".repeat(1700) },
	]);
	assert.match(result, /user: GitHub \[REDACTED\]/);
	assert.match(result, /assistant: response/);
	assert.doesNotMatch(result, /private|hidden|system-only|unfinished|github_pat_|q{1501}/);
	assert.match(result, /truncated/);
	assert.equal(excerpt([]), "");
});
