// Worker facet for `guardrails`:
// - Fast zero-overhead no-op when `policy.enabled === false` (default on every thread).
// - Enforces ordered `allow` / `deny` / `ask` rules in `ToolTask.beforeTool` before any tool runs.
//   - `deny` blocks immediately with zero wasted execution.
//   - `ask` parks the call via Pi Roam's native `Question` approval card (`RequestSettled`).
// - Exposes `guardrails__list_presets`, `guardrails__get_policy`, and `guardrails__set_policy` so a parent
//   thread can enforce and lock policies onto child and InstaBox VM YOLO threads.

import { arr, bool, contribute, defineFacet, obj, opt, Question, SessionId, str } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	defineExtension,
	hook,
	RequestSettled,
	raiseAsAgents,
	ToolTask,
	WorkerRuntime,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	DEFAULT_SESSION_POLICY,
	GuardrailPreset,
	GuardrailRule,
	GuardrailsHub,
	SessionGuardrailPolicy,
	SessionGuardrails,
} from "./contract.ts";
import { guardrailsPlugin } from "./plugin.ts";
import { evaluateGuardrails } from "./rules.ts";

const guardrailsNamespace = {
	name: "guardrails",
	description:
		"Declarative opt-in pre-tool permission rules. Every thread starts OFF by default. Parent threads can enforce and lock a guardrail preset or custom rules onto child or InstaBox VM threads via `guardrails__set_policy`.",
};

export default defineFacet((host) => {
	contribute(host, guardrailsPlugin.id("enforcer"), (self) => {
		const runtime = self.registry(WorkerRuntime);
		const harnessReg = self.registry(SessionHarness);
		const session = runtime.value.session;
		const remote = self.get(SessionGuardrails, { session });

		let activePolicy: SessionGuardrailPolicy = DEFAULT_SESSION_POLICY;
		let activeRules: readonly GuardrailRule[] = [];
		let policyLoaded = false;
		let rulesLoaded = false;
		let resolveReady: (() => void) | undefined;
		const readyPromise = new Promise<void>((resolve) => {
			resolveReady = resolve;
		});
		const markReady = () => {
			if (policyLoaded && rulesLoaded) resolveReady?.();
		};

		self.on(remote.policy, (ev) => {
			if (ev.kind === "value") {
				activePolicy = ev.value;
				policyLoaded = true;
				markReady();
			}
		});
		self.on(remote.effectiveRules, (ev) => {
			if (ev.kind === "value") {
				activeRules = ev.value;
				rulesLoaded = true;
				markReady();
			}
		});

		const tools = [
			defineTool({
				name: "guardrails__list_presets",
				scope: "main",
				description: "List all built-in and custom guardrail presets available to attach to sessions.",
				parameters: obj({}),
				structuredOutputSchema: obj({ presets: arr(GuardrailPreset) }),
				replay: "safe",
				execute: async (_args, _api, context) => {
					const presets = await chord(async (ctx) => {
						const hub = await ctx.get(GuardrailsHub, {});
						try {
							return [...hub.presets.value];
						} finally {
							hub.release();
						}
					}, context);
					return answered({ presets });
				},
			}),
			defineTool({
				name: "guardrails__get_policy",
				scope: "main",
				description: "Read the guardrail policy currently attached to a session (defaults to this session).",
				parameters: obj({ session: opt(SessionId) }),
				structuredOutputSchema: SessionGuardrailPolicy,
				replay: "safe",
				execute: async ({ session: target }, _api, context) => {
					const sid = target ?? session;
					const policy = await chord(async (ctx) => {
						const hub = await ctx.get(GuardrailsHub, {});
						try {
							return await hub.getPolicy({ session: sid }, ctx);
						} finally {
							hub.release();
						}
					}, context);
					return answered(policy);
				},
			}),
			defineTool({
				name: "guardrails__set_policy",
				scope: "main",
				description:
					"Attach, update, or lock a guardrail preset and/or custom rules on a target session (e.g. a child or InstaBox VM thread). Defaults `locked: true` when setting another session so the child cannot weaken or disable its own rules.",
				parameters: obj({
					session: SessionId,
					enabled: bool(),
					presetId: opt(str({ max: 80 })),
					customRules: opt(arr(GuardrailRule)),
					locked: opt(bool()),
				}),
				structuredOutputSchema: SessionGuardrailPolicy,
				execute: async (args, _api, context) => {
					const saved = await chord(async (ctx) => {
						const hub = await ctx.get(GuardrailsHub, {});
						try {
							return await hub.setPolicy(args, ctx);
						} finally {
							hub.release();
						}
					}, context);
					return answered(saved);
				},
			}),
		];

		const extension = defineExtension({
			name: "guardrails",
			namespace: guardrailsNamespace,
			tools,
			hooks: [
				hook(ToolTask, {
					beforeTool: async (call, api, context) => {
						// Never block reading guardrails status itself.
						if (call.name === "guardrails__list_presets" || call.name === "guardrails__get_policy") {
							return undefined;
						}
						// Wait briefly for persisted session policy to sync on cold worker start (fail-closed if unavailable).
						if (!policyLoaded || !rulesLoaded) {
							await Promise.race([
								readyPromise,
								new Promise<void>((resolve) => {
									const t = setTimeout(resolve, 3_000);
									t.unref();
								}),
							]);
							if (!policyLoaded || !rulesLoaded) {
								try {
									const fresh = await chord(async (ctx) => {
										const hub = await ctx.get(GuardrailsHub, {});
										try {
											const [pol, presets] = [await hub.getPolicy({ session }, ctx), [...hub.presets.value]];
											return { pol, presets };
										} finally {
											hub.release();
										}
									}, context);
									activePolicy = fresh.pol;
									const preset = fresh.presets.find((p) => p.id === fresh.pol.presetId);
									activeRules = [...(preset?.rules ?? []), ...fresh.pol.customRules];
									policyLoaded = true;
									rulesLoaded = true;
								} catch {
									return {
										block: "Guardrails policy could not be loaded before tool execution; failing closed.",
									};
								}
							}
						}
						// Zero-friction fast path: every thread starts OFF until opted in or parent-enforced.
						if (!activePolicy.enabled || activeRules.length === 0) return undefined;

						const open = harnessReg.value;
						const loc = open ? await open.location(conversationKey(api.conversationId), context) : undefined;
						const decision = evaluateGuardrails(activeRules, call, loc?.folder);
						if (!decision.matched) return undefined;

						const { rule } = decision;
						if (rule.effect === "allow") return undefined;
						if (rule.effect === "deny") {
							return {
								block: `Blocked by guardrail (${rule.id}): ${rule.reason || `Tool "${call.name}" denied by active session policy.`}`,
							};
						}

						// `ask`: suspend tool call and raise a native Pi Roam approval question.
						const memoKey = `guardrails.ask.${call.id}.${rule.id}`;
						const existingReq = await api.memo<string>(memoKey, context);
						if (existingReq) {
							const settled = await api.readSignal(RequestSettled, existingReq, context);
							if (settled?.kind === "value") {
								if (settled.value.status === "resolved") {
									const text =
										typeof settled.value.result === "object" &&
										settled.value.result !== null &&
										typeof (settled.value.result as Record<string, unknown>).text === "string"
											? String((settled.value.result as Record<string, unknown>).text)
											: JSON.stringify(settled.value.result ?? "");
									if (/allow|approve|yes/i.test(text)) return undefined;
								}
								return {
									block: `Blocked by guardrail (${rule.id}): approval declined or closed.`,
								};
							}
							if (settled?.kind === "expired") {
								return { block: `Blocked by guardrail (${rule.id}): approval request expired.` };
							}
							return { sleep: { signals: [RequestSettled.key(existingReq)] } };
						}

						const argsPreview = JSON.stringify(call.arguments ?? {}).slice(0, 500);
						const receipt = await raiseAsAgents(
							Question,
							{
								input: {
									question: `Guardrail "${rule.id}": Allow ${call.name}?`,
									choices: ["Allow once", "Deny"],
								},
								why: `${rule.reason || "Requires explicit confirmation."}\n\nArguments: ${argsPreview}`,
							},
							withRequestInvocation(
								{ conversationId: api.conversationId, callId: call.id, taskId: api.taskId },
								context,
							),
						);
						await api.memo(memoKey, receipt.request, context);
						return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
					},
				}),
			],
		});

		self.contribute(HarnessPlugins, [extension]);
	});
});
