// Focused unit tests for the native Inbox mapping/validation helpers (`acp/inbox.server.ts` and `acp/inbox.ts`).
// Mock data only: no ACP binary, no live prompts, no external calls.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import {
	approvalInputOf,
	isAntigravityProvider,
	isSamePendingPrompt,
	pendingPromptOf,
	planLiveResponse,
	samePrompt,
	validateElicitationContent,
} from "../inbox.server.ts";
import { AcpApprovalAnswer, AcpApprovalInput, AcpApprovalRequest } from "../inbox.ts";

function permissionState(overrides?: Partial<{ requestId: string; createdAt: number; acpSessionId: string }>) {
	return {
		acpSessionId: overrides?.acpSessionId ?? "acp-sess-1",
		pendingPermission: {
			requestId: overrides?.requestId ?? "perm-7",
			title: "Run git status",
			description: '{"command":"git status"}',
			kind: "execute",
			isInteraction: false,
			options: [
				{ optionId: "allow_once", name: "Allow once", kind: "allow_once" },
				{ optionId: "reject_once", name: "Reject", kind: "reject_once" },
			],
			createdAt: overrides?.createdAt ?? 1000,
		},
		pendingElicitation: null,
	};
}

function elicitationState(overrides?: Partial<{ requestId: string; createdAt: number; acpSessionId: string }>) {
	return {
		acpSessionId: overrides?.acpSessionId ?? "acp-sess-1",
		pendingPermission: null,
		pendingElicitation: {
			requestId: overrides?.requestId ?? "elicit-9",
			message: "Confirm deployment target",
			fields: [
				{
					name: "q1",
					label: "Target environment",
					description: "",
					type: "enum" as const,
					required: true,
					options: ["staging", "prod", "other"],
					allowOther: true,
				},
			],
			createdAt: overrides?.createdAt ?? 2000,
		},
	};
}

describe("native Inbox ACP mapping and live-prompt guards", () => {
	it("extracts the pending prompt snapshot and builds a valid request input", () => {
		const state = permissionState();
		const snapshot = pendingPromptOf(state);
		assert.ok(snapshot);
		assert.equal(snapshot.kind, "permission");
		assert.equal(snapshot.requestId, "perm-7");
		assert.equal(snapshot.acpSessionId, "acp-sess-1");

		const input = approvalInputOf({
			snapshot,
			session: "sess-thing-1",
			workspace: "ws-1",
			providerId: "prov-1",
			harness: "antigravity",
			sessionName: "Alice Session",
		});
		assert.equal(input.session, "sess-thing-1");
		assert.equal(input.options.length, 2);
		const problem = checkValue(AcpApprovalInput, input);
		assert.equal(problem, undefined, `input must satisfy the request schema: ${problem}`);
	});

	it("satisfies the declared request schema for an elicitation payload", () => {
		const snapshot = pendingPromptOf(elicitationState());
		assert.ok(snapshot);
		const input = approvalInputOf({
			snapshot,
			session: "sess-thing-2",
			workspace: "ws-2",
			providerId: "prov-2",
			harness: "mistral-vibe",
			sessionName: "Vibe Session",
		});
		assert.equal(input.kind, "elicitation");
		assert.equal(input.fields[0]?.allowOther, true);
		assert.equal(checkValue(AcpApprovalInput, input), undefined);
	});

	it("recognizes only the exact live prompt as the raised one", () => {
		const raised = pendingPromptOf(permissionState());
		assert.ok(raised);
		assert.equal(isSamePendingPrompt(pendingPromptOf(permissionState()), raised), true);
		// Same request id but a NEW prompt generation (different createdAt): stale, never applies.
		assert.equal(isSamePendingPrompt(pendingPromptOf(permissionState({ createdAt: 1001 })), raised), false);
		// A replaced prompt with a different id: stale.
		assert.equal(isSamePendingPrompt(pendingPromptOf(permissionState({ requestId: "perm-8" })), raised), false);
		// A new ACP session under the same thing: stale.
		assert.equal(
			isSamePendingPrompt(pendingPromptOf(permissionState({ acpSessionId: "acp-sess-2" })), raised),
			false,
		);
		// Prompt already cleared: stale.
		assert.equal(isSamePendingPrompt(undefined, raised), false);
		// Different prompt kind: stale.
		assert.equal(isSamePendingPrompt(pendingPromptOf(elicitationState()), raised), false);
	});

	it("treats a changed prompt description/title as a different prompt", () => {
		const a = pendingPromptOf(permissionState());
		assert.ok(a);
		const b = pendingPromptOf({
			...permissionState(),
			pendingPermission: { ...permissionState().pendingPermission, title: "Run rm -rf" },
		});
		assert.ok(b);
		assert.equal(samePrompt(a, b), false);
	});

	it("plans a live permission selection only for an offered option of the live prompt", () => {
		const raised = pendingPromptOf(permissionState());
		assert.ok(raised);
		const live = pendingPromptOf(permissionState());
		const plan = planLiveResponse(live, raised, { action: "selected", optionId: "allow_once" });
		assert.deepEqual(plan, { kind: "permission", answer: { outcome: "selected", optionId: "allow_once" } });
		// Unoffered option id: refused, never applies.
		assert.equal(planLiveResponse(live, raised, { action: "selected", optionId: "allow_all" }), undefined);
		// Empty option id: refused.
		assert.equal(planLiveResponse(live, raised, { action: "selected", optionId: "" }), undefined);
		// Permission answer with elicitation action: refused.
		assert.equal(planLiveResponse(live, raised, { action: "accept" }), undefined);
		// Stale (prompt replaced): refused even with an offered option.
		assert.equal(
			planLiveResponse(pendingPromptOf(permissionState({ createdAt: 1001 })), raised, {
				action: "selected",
				optionId: "allow_once",
			}),
			undefined,
		);
		// Explicit cancel is allowed only while the same prompt is live.
		assert.deepEqual(planLiveResponse(live, raised, { action: "cancelled" }), {
			kind: "permission",
			answer: { outcome: "cancelled" },
		});
	});

	it("validates elicitation answers against the live form schema", () => {
		const raised = pendingPromptOf(elicitationState());
		assert.ok(raised);
		const live = pendingPromptOf(elicitationState());
		assert.deepEqual(
			planLiveResponse(live, raised, {
				action: "accept",
				content: { q1: "prod", q1_other: "eu-west" },
			}),
			{
				kind: "elicitation",
				answer: { action: "accept", content: { q1: "prod", q1_other: "eu-west" } },
			},
		);
		// Missing required field: invalid.
		assert.equal(validateElicitationContent(raised, { action: "accept", content: {} }), undefined);
		// Off-enum value: invalid.
		assert.equal(validateElicitationContent(raised, { action: "accept", content: { q1: "moon" } }), undefined);
		// Non-string other text: invalid.
		assert.equal(
			validateElicitationContent(raised, { action: "accept", content: { q1: "other", q1_other: true } }),
			undefined,
		);
		assert.deepEqual(planLiveResponse(live, raised, { action: "decline" }), {
			kind: "elicitation",
			answer: { action: "decline" },
		});
		assert.deepEqual(planLiveResponse(live, raised, { action: "cancel" }), {
			kind: "elicitation",
			answer: { action: "cancel" },
		});
		// Stale elicitation prompt (different origin time): refused.
		assert.equal(
			planLiveResponse(pendingPromptOf(elicitationState({ createdAt: 2001 })), raised, {
				action: "accept",
				content: { q1: "staging" },
			}),
			undefined,
		);
	});

	it("declares the request type with the public schema and validates answers", () => {
		assert.equal(AcpApprovalRequest.name, "acp.approval");
		const permission = approvalInputOf({
			snapshot: pendingPromptOf(permissionState())!,
			session: "s",
			workspace: "w",
			providerId: "p",
			harness: "antigravity",
			sessionName: "n",
		});
		assert.equal(checkValue(AcpApprovalAnswer, { action: "selected", optionId: "allow_once" }), undefined);
		assert.equal(checkValue(AcpApprovalAnswer, { action: "cancelled" }), undefined);
		assert.throws(() =>
			AcpApprovalRequest.validateAnswer(permission as never, { action: "selected", optionId: "nope" } as never),
		);
		assert.throws(() => AcpApprovalRequest.validateAnswer(permission as never, { action: "accept" } as never));
		const elicit = approvalInputOf({
			snapshot: pendingPromptOf(elicitationState())!,
			session: "s",
			workspace: "w",
			providerId: "p",
			harness: "mistral-vibe",
			sessionName: "n",
		});
		assert.doesNotThrow(() => AcpApprovalRequest.validateAnswer(elicit as never, { action: "accept" } as never));
		assert.throws(() =>
			AcpApprovalRequest.validateAnswer(elicit as never, { action: "selected", optionId: "x" } as never),
		);
	});

	it("identifies Antigravity providers by harness, probed flag or binary name", () => {
		const base = {
			harness: "custom" as const,
			binaryPath: "/usr/local/bin/vibe-acp",
			info: { isAntigravity: false } as never,
		};
		assert.equal(isAntigravityProvider(base), false);
		assert.equal(isAntigravityProvider({ ...base, harness: "antigravity" }), true);
		assert.equal(isAntigravityProvider({ ...base, info: { isAntigravity: true } as never }), true);
		assert.equal(isAntigravityProvider({ ...base, binaryPath: "/opt/agy/bin/agy" }), true);
	});
});
