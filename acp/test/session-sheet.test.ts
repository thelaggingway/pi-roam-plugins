// Unit tests for the compact ACP session sheet's pure helpers and usage footer markup.
// Node cannot load `.tsx` directly, so this file registers a tiny `.tsx`/`.css` loader for the test
// (using the repository's TypeScript devDependency) before importing `../session-sheet.tsx`.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Preset } from "../../composer/presets.ts";
import { type AcpCapabilities, type AcpSessionState, emptyCapabilities, emptyUsageMetrics } from "../contract.ts";

import "./view-loader.ts";
const sheet = await import("../session-sheet.tsx");
function sessionWith(overrides: Partial<AcpSessionState> = {}): AcpSessionState {
	return {
		providerId: "prov-1" as AcpSessionState["providerId"],
		harness: "antigravity",
		folder: "/work/project",
		acpSessionId: "sess-1",
		status: "idle",
		retryMessage: "",
		error: "",
		model: "m-1",
		thoughtLevel: "high",
		mode: "code",
		models: [
			{ id: "m-1", name: "Model One" },
			{ id: "m-2", name: "Model Two" },
		],
		modes: [{ id: "code", name: "Code" }],
		configOptions: [],
		usage: emptyUsageMetrics(),
		capabilities: emptyCapabilities(),
		pendingPermission: null,
		pendingElicitation: null,
		transcript: [],
		updatedAt: 1_700_000_000_000,
		...overrides,
	};
}

const FULL_CAPS: AcpCapabilities = {
	protocolVersion: 1,
	loadSession: true,
	resumeSession: true,
	forkSession: true,
	closeSession: true,
};

describe("session-sheet metrics never invent zeros", () => {
	it("reports unknown for unreported usage values", () => {
		const metrics = sheet.tokenMetrics(emptyUsageMetrics());
		assert.deepEqual(
			metrics.map((m) => [m.key, m.value]),
			[
				["input", "Unknown"],
				["output", "Unknown"],
				["cached", "Unknown"],
			],
		);
		assert.deepEqual(
			sheet.contextMetrics(emptyUsageMetrics()).map((m) => m.value),
			["Unknown", "Unknown"],
		);
		assert.deepEqual(
			sheet.performanceMetrics(emptyUsageMetrics()).map((m) => m.value),
			["Unknown", "Unknown", "Unknown"],
		);
		const summary = sheet.usageSummary(emptyUsageMetrics());
		assert.equal(summary.tokens, "Tokens: Unknown");
		assert.equal(summary.context, "Context: Unknown");
		assert.equal(summary.performance, "Performance: Unknown");
	});

	it("formats reported usage values with units", () => {
		const usage = {
			inputTokens: 1200,
			outputTokens: 64,
			cachedTokens: 30,
			contextUsed: 1000,
			contextSize: 200000,
			costUsd: 0.1234,
			tokensPerSecond: 64.5,
			durationMs: 2500,
		};
		assert.deepEqual(
			sheet.tokenMetrics(usage).map((m) => m.value),
			["1,200", "64", "30"],
		);
		assert.deepEqual(
			sheet.contextMetrics(usage).map((m) => m.value),
			["1,000", "200,000"],
		);
		assert.deepEqual(
			sheet.performanceMetrics(usage).map((m) => m.value),
			["$0.1234", "64.5 tok/s", "2.5s"],
		);
		const summary = sheet.usageSummary(usage);
		assert.match(summary.tokens, /1,200/);
		assert.match(summary.tokens, /cached 30/);
		assert.match(summary.context, /1,000 \/ 200,000/);
		assert.match(summary.performance, /64\.5 tok\/s/);
		assert.match(summary.performance, /2\.5s/);
	});

	it("renders the usage footer with its stable data selectors", () => {
		const markup = renderToStaticMarkup(createElement(sheet.SessionUsageFooter, { usage: emptyUsageMetrics() }));
		assert.match(markup, /data-acp-usage-footer=""/);
		assert.match(markup, /data-acp-usage-tokens=""/);
		assert.match(markup, /data-acp-usage-context=""/);
		assert.match(markup, /data-acp-usage-perf=""/);
		assert.match(markup, /Tokens: Unknown/);
		assert.match(markup, /Context: Unknown/);
		assert.doesNotMatch(markup, /0\.0s/);
	});
});

describe("session-sheet capabilities and diagnostics", () => {
	it("gates Resume on capability, operate permission and busy state", () => {
		const operate = {} as NonNullable<Parameters<typeof sheet.canResumeSession>[1]>;
		assert.equal(sheet.canResumeSession(FULL_CAPS, operate, false), true);
		assert.equal(sheet.canResumeSession(FULL_CAPS, operate, true), false);
		assert.equal(sheet.canResumeSession(FULL_CAPS, undefined, false), false);
		assert.equal(sheet.canResumeSession(emptyCapabilities(), operate, false), false);
		assert.equal(sheet.canResumeSession({ ...emptyCapabilities(), loadSession: true }, operate, false), true);
	});

	it("gates Fork on capability, session id and operate permission", () => {
		const operate = {} as NonNullable<Parameters<typeof sheet.canResumeSession>[1]>;
		assert.equal(sheet.canForkSession(sessionWith({ capabilities: FULL_CAPS }), operate), true);
		assert.equal(sheet.canForkSession(sessionWith({ capabilities: FULL_CAPS, acpSessionId: "" }), operate), false);
		assert.equal(sheet.canForkSession(sessionWith({ capabilities: emptyCapabilities() }), operate), false);
		assert.equal(sheet.canForkSession(sessionWith({ capabilities: FULL_CAPS }), undefined), false);
	});

	it("reports protocol and capability diagnostics", () => {
		const rows = sheet.capabilityDiagnostics(FULL_CAPS);
		const byKey = new Map(rows.map((row) => [row.key, row.value]));
		assert.equal(byKey.get("protocolVersion"), "ACP v1");
		assert.equal(byKey.get("resumeSession"), "Supported");
		assert.equal(byKey.get("forkSession"), "Supported");
		const missing = new Map(sheet.capabilityDiagnostics(emptyCapabilities()).map((r) => [r.key, r.value]));
		assert.equal(missing.get("protocolVersion"), "Unknown");
		assert.equal(missing.get("resumeSession"), "Not supported");
	});

	it("includes connection, retry, error and busy diagnostics", () => {
		const base = sessionWith({ error: "boom", retryMessage: "retrying" });
		const rows = new Map(
			sheet.sessionDiagnostics(base, { offline: true, busy: true }).map((row) => [row.key, row.value]),
		);
		assert.equal(rows.get("connection"), "Interrupted");
		assert.equal(rows.get("error"), "boom");
		assert.equal(rows.get("retry"), "retrying");
		assert.equal(rows.get("busy"), "Busy");
		const online = new Map(
			sheet.sessionDiagnostics(sessionWith(), { offline: false, busy: false }).map((row) => [row.key, row.value]),
		);
		assert.equal(online.get("connection"), "Connected");
		assert.equal(online.has("busy"), false);
	});

	it("shows the current model name and status tone", () => {
		assert.equal(sheet.activeModelLabel(sessionWith()), "Model One");
		assert.equal(sheet.activeModelLabel(sessionWith({ model: "unknown-id" })), "unknown-id");
		assert.equal(sheet.statusTone("idle"), "ok");
		assert.equal(sheet.statusTone("running"), "warn");
		assert.equal(sheet.statusTone("waiting_permission"), "warn");
		assert.equal(sheet.statusTone("waiting_elicitation"), "warn");
		assert.equal(sheet.statusTone("error"), "error");
	});

	it("exports the component with the agreed props shape", () => {
		assert.equal(typeof sheet.SessionSheet, "function");
		// Compile-time shape check: every required prop is named and typed for integration.
		const props: import("../session-sheet.tsx").SessionSheetProps = {
			session: sessionWith(),
			operate: undefined,
			controlAction: {
				pending: false,
				error: undefined,
				run: async () => ({ kind: "done", value: undefined }) as never,
				overlap: async () => ({ kind: "done", value: undefined }) as never,
			},
			offered: [] as readonly Preset[],
			applyPreset: () => {},
			busy: false,
			offline: false,
		};
		assert.equal(props.session.status, "idle");
	});
});
