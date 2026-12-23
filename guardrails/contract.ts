// Shared contract for `guardrails`: declarative pre-tool permission rules, reusable presets,
// opt-in per-thread policies (OFF by default), and parent-locked policies for child & InstaBox VM threads.

import { arr, bool, method, obj, oneOf, opt, Server, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { guardrailsPlugin } from "./plugin.ts";

export const GuardrailEffect = oneOf("allow", "deny", "ask");
export type GuardrailEffect = Static<typeof GuardrailEffect>;

export const GuardrailRule = obj({
	id: str({ min: 1, max: 80 }),
	effect: GuardrailEffect,
	/** Tool name patterns (exact or glob with `*`, e.g. `bash`, `write`, `mcp__*`, `*`). */
	tools: arr(str({ min: 1, max: 120 })),
	/** Optional regex matched against JSON-serialized tool arguments. */
	argRegex: str({ max: 500 }),
	/** Optional path prefix matched against path-like args, or `$OUTSIDE_WORKSPACE`. */
	pathPrefix: str({ max: 300 }),
	/** Human/model-readable reason when blocked or asking for approval. */
	reason: str({ max: 400 }),
});
export type GuardrailRule = Static<typeof GuardrailRule>;

export const GuardrailPreset = obj({
	id: str({ min: 1, max: 80 }),
	name: str({ min: 1, max: 120 }),
	description: str({ max: 400 }),
	builtin: bool(),
	rules: arr(GuardrailRule),
});
export type GuardrailPreset = Static<typeof GuardrailPreset>;

export const SessionGuardrailPolicy = obj({
	/** Strictly FALSE by default on every thread unless explicitly opted in or set by a parent. */
	enabled: bool(),
	/** Optional preset ID whose rules are evaluated first. */
	presetId: str({ max: 80 }),
	/** Optional per-thread custom rules evaluated after any preset rules. */
	customRules: arr(GuardrailRule),
	/** When true, the target thread's own agent cannot weaken or disable this policy (owner UI can always unlock). */
	locked: bool(),
	/** Who applied the policy (e.g. `owner` or `parent:<sessionId>`). */
	setBy: str({ max: 120 }),
});
export type SessionGuardrailPolicy = Static<typeof SessionGuardrailPolicy>;

export const DEFAULT_SESSION_POLICY: SessionGuardrailPolicy = {
	enabled: false,
	presetId: "",
	customRules: [],
	locked: false,
	setBy: "",
};

/** Global preset catalog + owner/parent policy management remote. */
export const GuardrailsHub = guardrailsPlugin.remote("hub", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ isOwner: bool(), isWorker: bool(), session: opt(str()) }),
	state: {
		presets: arr(GuardrailPreset),
		canConfigure: bool(),
	},
	methods: {
		savePreset: method(
			obj({
				id: str({ min: 1, max: 80 }),
				name: str({ min: 1, max: 120 }),
				description: str({ max: 400 }),
				rules: arr(GuardrailRule),
			}),
			arr(GuardrailPreset),
		),
		deletePreset: method(obj({ id: str({ min: 1, max: 80 }) }), arr(GuardrailPreset)),
		getPolicy: method(obj({ session: SessionId }), SessionGuardrailPolicy),
		setPolicy: method(
			obj({
				session: SessionId,
				enabled: bool(),
				presetId: opt(str({ max: 80 })),
				customRules: opt(arr(GuardrailRule)),
				locked: opt(bool()),
			}),
			SessionGuardrailPolicy,
		),
	},
});

/** Per-session live watchable guardrail policy (watched by both the session worker and side pane). */
export const SessionGuardrails = guardrailsPlugin.remote("session", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({ canEdit: bool() }),
	state: {
		policy: SessionGuardrailPolicy,
		effectiveRules: arr(GuardrailRule),
		canEdit: bool(),
	},
	methods: {
		setPolicy: method(
			obj({
				enabled: bool(),
				presetId: opt(str({ max: 80 })),
				customRules: opt(arr(GuardrailRule)),
				locked: opt(bool()),
			}),
			SessionGuardrailPolicy,
		),
	},
});
