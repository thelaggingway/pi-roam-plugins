// Focused tests for `acp/delegate.server.ts` using a mocked caller Ctx (no real subprocesses, no live prompts):
// exact preset resolution, private Pi scratch child, approved-folder ACP child, onCreated before prompt,
// bounded final-assistant-only reads (never thinking/tools/system), and fail-closed refusals.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Ctx, type PiRoamPrincipal, Workspace } from "@earendil-works/pi-roam/v1";
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { OwnerAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { InstaboxMachineKind } from "../../fleet-instabox/contract.ts";
import { InstaboxController } from "../../fleet-instabox/own.ts";
import { AcpProviderKind, AcpSessionKind } from "../contract.ts";
import { type Child, launch, readChild, sendChild, stopChild } from "../delegate.server.ts";
import { Delegation } from "../orchestration.server.ts";

const PRESETS = [
	{ alias: "flash", provider: "", model: "Coralbricks/deepseek-v4.1-flash", thinking: "low" },
	{ alias: "dev", provider: "acp:prov-1", model: "gemini-3-pro", thinking: "off", acpLevel: "high" },
];

function piEntry(kind: string, model: unknown[]): unknown {
	return { id: 1, kind, model };
}

function harness(
	options: {
		readonly vibe?: boolean;
		readonly owner?: () => boolean;
		readonly prepare?: () => Promise<string>;
		readonly afterMake?: () => void;
		readonly principal?: PiRoamPrincipal | undefined;
		readonly presets?: unknown[];
	} = {},
) {
	const calls: string[] = [];
	let promptSubmitted = false;
	let createdBeforePrompt = false;
	let created: Child | undefined;
	const wsState = { present: true, run: "idle" };
	const piEntries = [
		piEntry("pi.harness.input", [{ role: "user", content: [{ type: "text", text: "do the task" }] }]),
		piEntry("pi.assistant", [
			{
				role: "assistant",
				stopReason: "stop",
				content: [
					{ type: "thinking", thinking: "SECRET_THINKING" },
					{ type: "text", text: "final answer" },
				],
			},
		]),
		piEntry("pi.assistant", [
			{ role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", name: "t" }] },
		]),
		{ id: 9, kind: "pi.tool-result", data: { said: "SECRET_TOOL" } },
	];
	const acpState = {
		status: "idle",
		transcript: [
			{
				id: "u1",
				role: "user",
				text: "ask",
				thought: "",
				tools: [],
				status: "done",
				error: "",
				createdAt: 1,
				updatedAt: 1,
			},
			{
				id: "a1",
				role: "assistant",
				text: "SECRET_THOUGHT",
				thought: "SECRET_THOUGHT",
				tools: [
					{ id: "t", title: "t", kind: "edit", status: "done", input: "SECRET_TOOL", output: "x", diffs: [] },
				],
				status: "streaming",
				error: "",
				createdAt: 1,
				updatedAt: 1,
			},
			{
				id: "a2",
				role: "assistant",
				text: "acp final answer",
				thought: "",
				tools: [],
				status: "done",
				error: "",
				createdAt: 2,
				updatedAt: 2,
			},
		],
	};
	const refs: unknown[] = [];
	const makeRef = (kind: string, fields: Record<string, unknown>) => {
		const ref = {
			...fields,
			release: () => calls.push(`release:${kind}`),
		};
		refs.push(ref);
		return ref;
	};
	const ctx = {
		principal: options.principal ?? { kind: "person", person: "alice", name: "Alice", signIn: "signin" },
		get: async (contract: unknown, params: Record<string, unknown>) => {
			calls.push(`get:${String(params?.kind ?? "")}`);
			if (contract === OwnerAccess) return makeRef("owner", { owner: { value: options.owner?.() ?? false } });
			if (contract === Things) return makeRef("things", { pi: async () => "root" });
			if (contract === InstaboxController)
				return makeRef("controller", {
					config: {
						value: { defaultSnapshotId: "snap", defaultTemplate: "fallback", defaultAutoSuspendSeconds: 333 },
					},
				});
			if (contract === InstaboxMachineKind.contract) {
				assert.equal(params.workspace, "root");
				return makeRef("fleet", {
					prepareThread: async (input: unknown) => {
						calls.push(`prepare:${params.thing}:${JSON.stringify(input)}`);
						if (!options.prepare) throw new Error("Unavailable VM");
						return options.prepare();
					},
				});
			}
			if (contract === MyPreferences) {
				return makeRef("prefs", {
					current: { value: { version: 1, value: options.presets ?? PRESETS } },
				});
			}
			if (contract === SessionModels) {
				return makeRef("session-models", {
					complete: { value: true, watch: async () => ({ value: true, stop: async () => {} }) },
					providers: { value: ["prov-1"] },
				});
			}
			if (contract === AcpProviderKind.contract) {
				return makeRef("acp-provider", {
					info: {
						value: {
							harness: options.vibe ? "mistral-vibe" : "antigravity",
							configOptions: [
								{ id: "thinking", category: "thought_level", choices: [{ value: "high" }, { value: "max" }] },
							],
							models: options.vibe
								? [{ id: "mistral-5-0-flash", name: "Mistral 5 Flash (Preview)" }]
								: [{ id: "gemini-3-pro", name: "Gemini 3 Pro", thoughtLevels: ["low", "high"] }],
						},
					},
				});
			}
			if (contract === AcpSessionKind.contract) {
				return makeRef("acp-session", {
					session: { value: acpState },
					prompt: async ({ text }: { text: string }) => {
						promptSubmitted = true;
						calls.push(`acp:prompt:${text}`);
						return acpState;
					},
					cancel: async () => {
						calls.push("acp:cancel");
						return acpState;
					},
				});
			}
			if (contract === AgentConversation) {
				return makeRef("conversation", {
					submit: async ({ parts }: { parts: string[] }) => {
						promptSubmitted = true;
						calls.push(`pi:submit:${parts.join("")}`);
					},
					abort: async () => {
						calls.push("pi:abort");
					},
					entries: async () => ({ items: piEntries, more: false }),
				});
			}
			if (contract === Workspace) {
				return makeRef("workspace", {
					info: { value: wsState },
					activity: {
						watch: async () => ({
							value: { summary: { run: wsState.run } },
							stop: async () => {},
						}),
					},
					makeWorkspace: async (input: unknown) => {
						calls.push(`pi:make:${JSON.stringify(input)}`);
						options.afterMake?.();
						return { workspace: "pi-sess-1" };
					},
					makeThing: async (input: unknown) => {
						if (params.workspace === "root") {
							calls.push(`vm:make:${JSON.stringify(input)}`);
							return { thing: "fresh" };
						}
						calls.push(`acp:make:${JSON.stringify(input)}`);
						return { thing: "acp-sess-1" };
					},
				});
			}
			if (typeof params?.provider === "string") {
				return makeRef("provider-models", {
					models: {
						watch: async () => ({
							value: { rows: [{ model: "Coralbricks/deepseek-v4.1-flash" }] },
							stop: async () => {},
						}),
					},
				});
			}
			throw new Error(`unexpected get ${String(contract)}`);
		},
	} as unknown as Ctx<PiRoamPrincipal>;
	const onCreated = (child: Child) => {
		created = child;
		if (!promptSubmitted) createdBeforePrompt = true;
	};
	return { ctx, calls, onCreated, created: () => created, createdBeforePrompt: () => createdBeforePrompt };
}

describe("acp delegate.server", () => {
	it("fails closed for non-person callers and unknown/inexact presets", async () => {
		const server = harness({ principal: { kind: "server" } });
		await assert.rejects(
			launch(server.ctx, "ws" as never, "Child", "flash", "hi", "", server.onCreated),
			/forbidden|person/i,
		);
		const person = harness();
		await assert.rejects(
			launch(person.ctx, "ws" as never, "Child", "@missing", "hi", "", person.onCreated),
			/Unknown preset/,
		);
		await assert.rejects(
			launch(person.ctx, "ws" as never, "Child", "FLASH", "hi", "", person.onCreated),
			/Unknown preset/,
		);
		await assert.rejects(launch(person.ctx, "ws" as never, " ", "flash", "hi", "", person.onCreated), /name/i);
		await assert.rejects(launch(person.ctx, "ws" as never, "Child", "flash", "  ", "", person.onCreated), /prompt/i);
	});

	it("launches a private Pi scratch child, calls onCreated before submit, and reads only final assistant text", async () => {
		const h = harness();
		const child = await launch(
			h.ctx,
			"ws" as never,
			" Helper ",
			"flash",
			"do the task",
			"ignored-folder",
			h.onCreated,
		);
		assert.deepEqual(child, { kind: "pi", id: "pi-sess-1", workspace: "pi-sess-1" });
		assert.equal(h.createdBeforePrompt(), true);
		assert.equal(
			h.calls.some((call) => call.startsWith("pi:make:") && call.includes('"shared":false')),
			true,
		);
		assert.equal(
			h.calls.some((call) => call.includes('"location":null')),
			true,
		);
		assert.equal(h.calls.includes("pi:submit:do the task"), true);

		const read = await readChild(h.ctx, child);
		assert.equal(read.status, "idle");
		assert.equal(read.reply, "final answer");
		assert.doesNotMatch(read.reply, /SECRET|thinking|tool/i);
	});

	it("launches an ACP child only with an approved folder and verifies model and thought level", async () => {
		const h = harness();
		await assert.rejects(launch(h.ctx, "ws" as never, "Dev", "dev", "go", "", h.onCreated), /approved folder/i);
		const child = await launch(h.ctx, "ws" as never, "Dev", "@dev", "go", " /repo ", h.onCreated);
		assert.deepEqual(child, { kind: "acp", id: "acp-sess-1", workspace: "ws" });
		assert.equal(h.createdBeforePrompt(), true);
		assert.equal(
			h.calls.some((call) => call.startsWith("acp:make:") && call.includes('"folder":"/repo"')),
			true,
		);
		assert.equal(h.calls.includes("acp:prompt:go"), true);
		const read = await readChild(h.ctx, child);
		assert.equal(read.status, "idle");
		assert.equal(read.reply, "acp final answer");
		assert.doesNotMatch(read.reply, /SECRET/);
	});

	it("uses the advertised Vibe option only when model-level choices are absent", async () => {
		const preset = {
			alias: "mistral-5-flash",
			provider: "acp:prov-1",
			model: "mistral-5-0-flash",
			thinking: "off",
			acpLevel: "high",
		};
		const h = harness({ vibe: true, presets: [preset] });
		await launch(h.ctx, "ws" as never, "Mistral", preset.alias, "go", "/repo", h.onCreated);
		assert.ok(h.calls.some((c) => c.includes('"thoughtLevel":"high"') && c.includes("mistral-5-0-flash")));
		const bad = harness({ vibe: true, presets: [{ ...preset, acpLevel: "medium" }] });
		await assert.rejects(
			launch(bad.ctx, "ws" as never, "Mistral", preset.alias, "go", "/repo", bad.onCreated),
			/thought level/i,
		);
	});
	it("rejects unsupported ACP model or thought level, and validates children before send/stop/read", async () => {
		const h = harness({
			presets: [{ alias: "bad", provider: "acp:prov-1", model: "gemini-3-pro", thinking: "off", acpLevel: "max" }],
		});
		await assert.rejects(launch(h.ctx, "ws" as never, "Dev", "bad", "go", "/repo", h.onCreated), /thought level/i);
		await assert.rejects(sendChild(h.ctx, { kind: "bogus" as never, id: "x", workspace: "ws" }, "hi"), /kind/i);
		await assert.rejects(sendChild(h.ctx, { kind: "pi", id: "", workspace: "ws" }, "hi"), /id/i);
		await assert.rejects(readChild(h.ctx, { kind: "acp", id: "x", workspace: "" }), /workspace/i);
		const server = harness({ principal: { kind: "server" } });
		await assert.rejects(stopChild(server.ctx, { kind: "acp", id: "x", workspace: "ws" }), /person/i);
	});

	it("routes sendChild and stopChild to the right child kind and bounds long replies", async () => {
		const h = harness();
		const pi: Child = { kind: "pi", id: "pi-sess-1", workspace: "pi-sess-1" };
		await sendChild(h.ctx, pi, "next");
		await stopChild(h.ctx, pi);
		assert.equal(h.calls.includes("pi:submit:next"), true);
		assert.equal(h.calls.includes("pi:abort"), true);

		const acp: Child = { kind: "acp", id: "acp-sess-1", workspace: "ws" };
		await sendChild(h.ctx, acp, "next");
		await stopChild(h.ctx, acp);
		assert.equal(h.calls.includes("acp:prompt:next"), true);
		assert.equal(h.calls.includes("acp:cancel"), true);

		const longText = "y".repeat(10_000);
		const big = harness();
		const convRef = {
			submit: async () => {},
			abort: async () => {},
			entries: async () => ({
				items: [
					piEntry("pi.assistant", [
						{ role: "assistant", stopReason: "stop", content: [{ type: "text", text: longText }] },
					]),
				],
				more: false,
			}),
			release: () => {},
		};
		const originalGet = big.ctx.get.bind(big.ctx);
		(big.ctx as unknown as { get: (contract: unknown, params: Record<string, unknown>) => Promise<unknown> }).get =
			async (contract: unknown, params: Record<string, unknown>) =>
				contract === AgentConversation ? convRef : originalGet(contract as never, params as never);
		const bounded = await readChild(big.ctx, { kind: "pi", id: "pi-sess-1", workspace: "pi-sess-1" });
		assert.equal(bounded.reply.length <= 4000, true);
		assert.match(bounded.reply, /truncated/);
		assert.equal(ROOT_MAIN, "1");
	});
});

describe("owner-reviewed placement", () => {
	const shared = { mode: "shared", machine: "chosen", repo: "/data/repo" } as const;
	const pi = { alias: "flash", provider: "", model: "Coralbricks/deepseek-v4.1-flash", thinking: "low" } as const;
	const request = { action: "launch", name: "Helper", preset: "flash", text: "task", placement: { mode: "new" } };
	it("provisions once with Fleet defaults and submits only in the prepared private session", async () => {
		const h = harness({ owner: () => true, prepare: async () => "/configured" });
		await launch(h.ctx, "ws" as never, "Pi", "flash", "task", "/host", h.onCreated, pi, undefined, { mode: "new" });
		const actions = h.calls.filter((c) => /^(vm:make|prepare|pi:)/.test(c));
		assert.equal(actions.length, 4);
		assert.match(actions[0]!, /^vm:make:.*"mode":"provision".*"autoSuspendSeconds":333.*"snapshotId":"snap"/);
		assert.doesNotMatch(actions[0]!, /boundSessionId|template/);
		assert.equal(actions[1], 'prepare:fresh:{"shared":false,"repo":""}');
		assert.match(actions[2]!, /"shared":false.*"machine":"fresh","folder":"\/configured"/);
		assert.equal(actions[3], "pi:submit:task");
	});
	it("provisions a shared snapshot only on explicit first-child approval", async () => {
		const h = harness({ owner: () => true, prepare: async () => "/data/workspace-pi-child" });
		await launch(h.ctx, "ws" as never, "Pi", "flash", "task", "/host", h.onCreated, pi, undefined, {
			mode: "new-shared",
			repo: "/data/workspace",
		});
		const calls = h.calls.filter((c) => c.startsWith("vm:make:"));
		assert.equal(calls.length, 1);
		assert.match(calls[0]!, /"boundSessionId":"\*".*"snapshotId":"snap"/);
		assert.ok(h.calls.includes('prepare:fresh:{"shared":true,"repo":"/data/workspace"}'));
		assert.ok(h.calls.some((c) => c.includes('"folder":"/data/workspace-pi-child"')));
	});
	it("rejects non-owners, ACP placement, relative repos and stale machines without fallback", async () => {
		for (const [preset, owner, placement, error] of [
			["flash", false, { mode: "new" }, /owner/],
			["flash", true, { mode: "new-shared", repo: "/data/workspace/../wrong" }, /before provisioning/],
			["dev", true, shared, /native Pi/],
			["flash", true, { ...shared, repo: "relative" }, /absolute/],
			["flash", true, shared, /Unavailable VM/],
		] as const) {
			const h = harness({ owner: () => owner });
			await assert.rejects(
				launch(
					h.ctx,
					"ws" as never,
					"child",
					preset,
					"task",
					"/host",
					h.onCreated,
					undefined,
					undefined,
					placement,
				),
				error,
			);
			assert.ok(!h.calls.some((c) => /:make:|:submit:|:prompt:/.test(c)));
		}
	});
	for (const scenario of [
		"deny",
		"revoke during preparation",
		"revoke after creation",
		"lose owner access",
		"approve",
		"ignore model placement",
	] as const)
		it(scenario, async () => {
			const group = new Delegation("alice");
			await group.open();
			try {
				let owner = true;
				const h = harness({
					owner: () => owner,
					prepare: async () => {
						if (scenario === "revoke during preparation") group.close();
						if (scenario === "lose owner access") owner = false;
						return "/worktree";
					},
					afterMake: () => {
						if (scenario === "revoke after creation") group.close();
					},
				});
				const waiting = group.localRequest()(request);
				const pending = group.info().pending[0]!;
				assert.ok(!("placement" in pending));
				const decision = group.decide(
					h.ctx,
					"ws" as never,
					"/host",
					pending.id,
					scenario !== "deny",
					pi,
					undefined,
					scenario === "ignore model placement" ? undefined : shared,
				);
				if (scenario.startsWith("revoke") || scenario === "lose owner access")
					await assert.rejects(decision, /revoked|owner/);
				else await decision;
				const message = await waiting;
				assert.ok(!h.calls.some((c) => c.startsWith("vm:make:")));
				if (scenario === "deny") {
					assert.match(message, /Denied/);
					assert.deepEqual(h.calls, []);
					return;
				}
				if (scenario === "ignore model placement") {
					assert.ok(h.calls.some((c) => c.includes('"location":null')));
					return;
				}
				assert.ok(h.calls.includes('prepare:chosen:{"shared":true,"repo":"/data/repo"}'));
				assert.equal(h.calls.includes("pi:submit:task"), scenario === "approve");
				assert.equal(
					h.calls.some((c) => c.includes('"machine":"chosen","folder":"/worktree"')),
					scenario === "approve" || scenario === "revoke after creation",
				);
				assert.ok(!message.includes("/worktree"));
			} finally {
				group.close();
			}
		});
});
