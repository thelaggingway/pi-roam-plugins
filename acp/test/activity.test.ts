import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import "./view-loader.ts";
const { Activity } = await import("../activity.tsx");

import type { AcpToolCallItem, AcpTranscriptItem } from "../contract.ts";

function tool(id: string, overrides: Partial<AcpToolCallItem> = {}): AcpToolCallItem {
	return {
		id,
		title: `Tool ${id}`,
		kind: "edit",
		status: "completed",
		input: "",
		output: "",
		diffs: [],
		...overrides,
	};
}

function turn(overrides: Partial<AcpTranscriptItem> = {}): AcpTranscriptItem {
	return {
		id: "t1",
		role: "assistant",
		text: "",
		thought: "",
		tools: [],
		status: "done",
		error: "",
		createdAt: 1000,
		updatedAt: 1500,
		...overrides,
	};
}

function render(item: AcpTranscriptItem): string {
	return renderToStaticMarkup(createElement(Activity, { item }));
}

it("keeps a single tool as one closed row and preserves the thought block", () => {
	const markup = render(
		turn({
			thought: "Plan first\nsecond line",
			tools: [tool("a", { title: "Edit hello.ts", diffs: [{ path: "hello.ts", oldText: "a", newText: "b" }] })],
		}),
	);
	assert.match(markup, /data-acp-thought=""/);
	assert.match(markup, /Thinking · Plan first/);
	assert.match(markup, /data-acp-tool-card="a"/);
	assert.match(markup, /data-acp-tool-status="completed"/);
	assert.match(markup, /data-acp-tool-diff="hello.ts"/);
	assert.doesNotMatch(markup, /data-acp-activity-group/);
	assert.doesNotMatch(markup, /<details[^>]*data-acp-tool-card="a"[^>]*open/);
});

it("collapses multiple tools into a closed group with count, types, timing, current activity and failed count", () => {
	const markup = render(
		turn({
			status: "streaming",
			updatedAt: 3500,
			durationMs: 2500,
			tools: [
				tool("a", { title: "Read file", kind: "read" }),
				tool("b", { title: "Edit hello.ts", kind: "edit", status: "failed", input: '{"path":"hello.ts"}' }),
				tool("c", { title: "Run tests", kind: "execute", status: "in_progress", output: "running" }),
			],
		}),
	);
	assert.match(markup, /data-acp-activity-group=""/);
	assert.match(markup, /data-acp-activity-count="3"/);
	assert.match(markup, /3 tools · read, edit, execute/);
	assert.match(markup, /data-acp-activity-timing="">2\.5s/);
	assert.match(markup, /data-acp-activity-current="">Run tests · in_progress/);
	assert.match(markup, /data-acp-activity-failed="1">1 failed/);
	// All streamed details stay in the DOM for expansion, including failed tools.
	assert.equal((markup.match(/data-acp-tool-card=/g) ?? []).length, 3);
	assert.match(markup, /data-acp-tool-card="b"/);
	assert.match(markup, /path&quot;:&quot;hello\.ts|"path":"hello\.ts"/);
	assert.doesNotMatch(markup, /data-acp-activity-group=""[^>]*open/);
});
