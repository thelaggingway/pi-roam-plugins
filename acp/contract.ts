// Public contract for `acp`: standalone ACP provider and session kinds.
// Exported as `./contract` so other plugins (such as `ascend`) can embed and type-check against it.

import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	int,
	map,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	PersonId,
	participant,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Preset } from "../composer/presets.ts";
import { maxBytes, maxFiles, maxPrompt } from "./attachments.ts";
import { messages } from "./messages.ts";
import { DelegationInfo } from "./orchestration.ts";
import { acpPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

// Only on person-reviewed calls, never part of an agent proposal.
export const PiPlacement = union([
	obj({ mode: oneOf("new") }),
	obj({ mode: oneOf("new-shared"), repo: str({ min: 1, max: 4096 }) }),
	obj({ mode: oneOf("shared"), machine: str({ min: 1, max: 200 }), repo: str({ min: 1, max: 4096 }) }),
]);
export type PiPlacement = Static<typeof PiPlacement>;

/** Supported ACP agent harnesses. */
export const AcpHarness = oneOf("antigravity", "mistral-vibe", "custom");
export type AcpHarness = Static<typeof AcpHarness>;

/** Authentication state summary (contains zero secret values). */
export const AcpAuthStatus = oneOf("unknown", "authenticated", "unauthenticated", "in_progress", "error");
export type AcpAuthStatus = Static<typeof AcpAuthStatus>;

/** Lifecycle status of an ACP session. */
export const AcpSessionStatus = oneOf("idle", "running", "waiting_permission", "waiting_elicitation", "error");
export type AcpSessionStatus = Static<typeof AcpSessionStatus>;

/** A selectable option value for an ACP config option (model, thought_level, mode, etc.). */
export const AcpConfigChoice = obj({
	value: str(),
	name: str(),
	description: opt(str()),
});
export type AcpConfigChoice = Static<typeof AcpConfigChoice>;

/** A configurable ACP session option advertised by the agent. */
export const AcpConfigOption = obj({
	id: str(),
	name: str(),
	category: str(),
	current: str(),
	choices: arr(AcpConfigChoice),
});
export type AcpConfigOption = Static<typeof AcpConfigOption>;

/** Model metadata cached from an ACP provider or session. */
export const AcpModelInfo = obj({
	id: str(),
	name: str(),
	description: opt(str()),
	thoughtLevels: opt(arr(str())),
});
export type AcpModelInfo = Static<typeof AcpModelInfo>;

/** Session mode metadata cached from an ACP provider or session. */
export const AcpModeInfo = obj({
	id: str(),
	name: str(),
	description: opt(str()),
});
export type AcpModeInfo = Static<typeof AcpModeInfo>;

/** Negotiated ACP protocol and session capabilities. */
export const AcpCapabilities = obj({
	protocolVersion: int(),
	loadSession: bool(),
	resumeSession: bool(),
	forkSession: bool(),
	closeSession: bool(),
});
export type AcpCapabilities = Static<typeof AcpCapabilities>;

/** Safe viewer-readable auth summary persisted in SQLite (never contains tokens, API keys, or login URLs/codes). */
export const AcpAuthSummary = obj({
	status: AcpAuthStatus,
	method: str(),
	detail: str(),
	hasApiKey: bool(),
	updatedAt: int(),
});
export type AcpAuthSummary = Static<typeof AcpAuthSummary>;

/** Ephemeral owner-only headless login challenge returned live from server memory (never persisted in SQLite). */
export const AcpLoginChallenge = obj({
	status: AcpAuthStatus,
	method: str(),
	detail: str(),
	loginUrl: str(),
	userCode: str(),
	updatedAt: int(),
});
export type AcpLoginChallenge = Static<typeof AcpLoginChallenge>;

/** Public provider state (zero secrets). */
export const AcpProviderInfo = obj({
	harness: AcpHarness,
	machine: MachineId,
	binaryPath: str(),
	profileDir: str(),
	ownerPerson: PersonId,
	detectedAgentName: str(),
	detectedVersion: str(),
	isAntigravity: bool(),
	auth: AcpAuthSummary,
	capabilities: AcpCapabilities,
	models: arr(AcpModelInfo),
	modes: arr(AcpModeInfo),
	configOptions: arr(AcpConfigOption),
	updatedAt: int(),
});
export type AcpProviderInfo = Static<typeof AcpProviderInfo>;

/** Input when creating an ACP provider thing. */
export const AcpProviderInput = obj({
	harness: AcpHarness,
	machine: opt(MachineId),
	binaryPath: opt(str({ max: 500 })),
	profileDir: opt(str({ max: 500 })),
});
export type AcpProviderInput = Static<typeof AcpProviderInput>;

/** Default view for `AcpProviderKind`. */
export const AcpProviderView = acpPlugin.view("provider");

/**
 * Standalone ACP provider (`acp.provider`): owns binary config, isolated `0700` profile directory,
 * auth flow summary, and cached model/mode/config-option discovery.
 * Never implements `pi.providers.model-provider`.
 */
export const AcpProviderKind = acpPlugin.thing("provider", {
	version: 1,
	make: { atLeast: admin, for: "people" },
	input: AcpProviderInput,
	state: {
		info: AcpProviderInfo,
	},
	methods: {
		/** Probes binary version, ACP `initialize` capabilities, and cached models/modes/configOptions. */
		refreshModels: method(obj({}), AcpProviderInfo),
		/** Starts a headless sign-in flow (`agy acp --login` or `vibe-acp --setup`); returns ephemeral challenge. */
		startLogin: method(obj({ method: opt(str({ max: 100 })) }), AcpLoginChallenge),
		/** Reads the active ephemeral login URL/device code from server memory (owner/configure only). */
		getLoginChallenge: method(obj({}), AcpLoginChallenge),
		/** Submits a pasted auth code to the active headless sign-in process. */
		completeLogin: method(obj({ code: str({ min: 1, max: 4000 }) }), AcpAuthSummary),
		/** Stores an API key in Pi Roam `Secrets` (never in SQL). */
		setApiKey: method(obj({ apiKey: str({ min: 1, max: 4000 }) }), AcpAuthSummary),
		/** Removes any stored API key from Pi Roam `Secrets`. */
		clearApiKey: method(obj({}), AcpAuthSummary),
		/** Updates the binary path override. */
		updateConfig: method(obj({ binaryPath: opt(str({ max: 500 })) }), AcpProviderInfo),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["info"], atLeast: viewer },
		configure: {
			label: messages.message("tickConfigure"),
			gives: [
				"read",
				"refreshModels",
				"startLogin",
				"getLoginChallenge",
				"completeLogin",
				"setApiKey",
				"clearApiKey",
				"updateConfig",
			],
			atLeast: admin,
			for: "people",
		},
	},
});

export type AcpProviderId = IdOf<typeof AcpProviderKind>;
export const AcpProviderId = str<AcpProviderId>({ min: 1, max: 200 });

/** File diff attached to an ACP tool call. */
export const AcpToolDiff = obj({
	path: str(),
	oldText: opt(str()),
	newText: str(),
});
export type AcpToolDiff = Static<typeof AcpToolDiff>;

/** Tool call item rendered inside an assistant turn. */
export const AcpToolCallItem = obj({
	id: str(),
	title: str(),
	kind: str(),
	status: str(),
	input: str(),
	output: str(),
	diffs: arr(AcpToolDiff),
});
export type AcpToolCallItem = Static<typeof AcpToolCallItem>;

/** One turn in an ACP session transcript. */
export const AcpTranscriptItem = obj({
	id: str(),
	role: oneOf("user", "assistant", "system"),
	text: str(),
	thought: str(),
	tools: arr(AcpToolCallItem),
	status: oneOf("streaming", "done", "cancelled", "error"),
	error: str(),
	createdAt: int(),
	updatedAt: int(),
	ttftMs: opt(int()),
	durationMs: opt(int()),
	outputTokens: opt(int()),
	tokensPerSecond: opt(num()),
});
export type AcpTranscriptItem = Static<typeof AcpTranscriptItem>;

/** Usage and performance metrics reported by the ACP agent. */
export const AcpUsageMetrics = obj({
	inputTokens: int(),
	outputTokens: int(),
	cachedTokens: int(),
	contextUsed: int(),
	contextSize: int(),
	costUsd: num(),
	tokensPerSecond: num(),
	durationMs: int(),
});
export type AcpUsageMetrics = Static<typeof AcpUsageMetrics>;

/** A selectable option in a live `session/request_permission` prompt. */
export const AcpPermissionOption = obj({
	optionId: str(),
	name: str(),
	kind: str(),
});
export type AcpPermissionOption = Static<typeof AcpPermissionOption>;

/** A live permission or `interaction_*` question awaiting human response. */
export const AcpPendingPermission = obj({
	requestId: str(),
	title: str(),
	description: str(),
	kind: str(),
	isInteraction: bool(),
	options: arr(AcpPermissionOption),
	createdAt: int(),
});
export type AcpPendingPermission = Static<typeof AcpPendingPermission>;

/** One field in an `elicitation/create` form request. */
export const AcpElicitationField = obj({
	name: str(),
	label: str(),
	description: str(),
	type: oneOf("string", "boolean", "enum", "number"),
	required: bool(),
	options: arr(str()),
	allowOther: bool(),
});
export type AcpElicitationField = Static<typeof AcpElicitationField>;

/** A live `elicitation/create` request awaiting human form submission. */
export const AcpPendingElicitation = obj({
	requestId: str(),
	message: str(),
	fields: arr(AcpElicitationField),
	createdAt: int(),
});
export type AcpPendingElicitation = Static<typeof AcpPendingElicitation>;

/** Prompt-only; image bytes are not stored in transcript rows. */
export const AcpImage = obj({
	mimeType: oneOf("image/png", "image/jpeg", "image/webp"),
	data: str({ min: 4, max: 4 * Math.ceil(maxBytes / 3) }),
});
export type AcpImage = Static<typeof AcpImage>;

/** Side-effect-free Git checkpoint record captured for an ACP session folder. */
export const AcpCheckpoint = obj({
	id: str(),
	at: int(),
	folder: str(),
	treeHash: str(),
	headRef: str(),
	label: str(),
});
export type AcpCheckpoint = Static<typeof AcpCheckpoint>;

/** Full live state of an ACP session thing. */
export const AcpSessionState = obj({
	providerId: AcpProviderId,
	harness: AcpHarness,
	folder: str(),
	acpSessionId: str(),
	status: AcpSessionStatus,
	retryMessage: str(),
	error: str(),
	model: str(),
	thoughtLevel: str(),
	mode: str(),
	models: arr(AcpModelInfo),
	modes: arr(AcpModeInfo),
	configOptions: arr(AcpConfigOption),
	usage: AcpUsageMetrics,
	capabilities: AcpCapabilities,
	pendingPermission: union([AcpPendingPermission, nul()]),
	pendingElicitation: union([AcpPendingElicitation, nul()]),
	transcript: arr(AcpTranscriptItem),
	updatedAt: int(),
});
export type AcpSessionState = Static<typeof AcpSessionState>;

/** Input when creating an ACP session thing. */
export const AcpSessionInput = obj({
	providerId: AcpProviderId,
	folder: str({ min: 1, max: 1000 }),
	model: opt(str({ max: 200 })),
	thoughtLevel: opt(str({ max: 100 })),
	mode: opt(str({ max: 100 })),
});
export type AcpSessionInput = Static<typeof AcpSessionInput>;

/** Default view for `AcpSessionKind`. */
export const AcpSessionView = acpPlugin.view("session");

const localSelection = { names: arr(str({ max: 40 }), { max: 8 }), machineFile: bool() };

/**
 * Standalone ACP session (`acp.session`): drives a live ACP agent session with streaming text,
 * thinking, tool calls/diffs, live permission & elicitation dialogs, model/thought_level/mode controls,
 * cancel, resume, fork, and usage metrics.
 */
export const AcpSessionKind = acpPlugin.thing("session", {
	version: 1,
	make: { atLeast: editor },
	input: AcpSessionInput,
	state: {
		session: AcpSessionState,
		localMode: union([obj({ id: str(), names: arr(str()) }), nul()]),
		summary: obj({ harness: AcpHarness, folder: str(), model: str(), status: AcpSessionStatus, updatedAt: int() }),
	},
	methods: {
		/** Sends a prompt turn to the ACP agent (reconnects via session/resume if idle or after crash). */
		prompt: method(
			obj({
				text: str({ min: 1, max: maxPrompt }),
				images: opt(arr(AcpImage, { max: maxFiles })),
				delegate: opt(bool()),
				threadLocal: opt(str({ min: 1, max: 80 })),
				local: opt(obj({ ...localSelection, receipt: str({ max: 80 }) })),
				/** Ephemeral, explicitly supplied by the provider owner. Never copy to session or prompt text. */
				githubToken: opt(str({ min: 1, max: 255 })),
			}),
			AcpSessionState,
		),
		handoff: method(
			obj({
				placement: opt(PiPlacement),
				target: Preset,
				folder: opt(str({ max: 1000 })),
				text: str({ min: 1, max: 20000 }),
			}),
			str(),
		),
		reviewExisting: method(
			obj({ session: str({ max: 36 }), text: str({ min: 1, max: 20000 }) }),
			obj({ session: str(), name: str(), shared: bool(), requestId: str() }),
		),
		sendExisting: method(
			obj({ session: str({ max: 36 }), text: str({ min: 1, max: 20000 }), requestId: str({ max: 36 }) }),
			obj({ status: oneOf("accepted", "denied", "unknown"), requestId: str() }),
		),
		keepLocal: method(obj({ ...localSelection, receipt: str({ max: 80 }) }), nul()),
		disableLocal: method(obj({ id: str({ max: 80 }) }), nul()),
		localReview: method(
			obj(localSelection),
			obj({
				receipt: str(),
				binary: str(),
				available: arr(str()),
				servers: arr(obj({ name: str(), command: str(), args: arr(str()) })),
			}),
		),
		proposals: method(obj({}), DelegationInfo),
		decide: method(
			obj({
				id: str({ max: 80 }),
				allow: bool(),
				placement: opt(PiPlacement),
				target: opt(Preset),
				requestId: opt(str({ max: 80 })),
			}),
			nul(),
		),
		/** Cancels any active turn and answers pending permission/elicitation requests as cancelled. */
		cancel: method(obj({}), AcpSessionState),
		/** Responds to a live `session/request_permission` prompt (including `interaction_*` questions). */
		respondPermission: method(
			obj({
				requestId: str({ min: 1, max: 200 }),
				outcome: oneOf("selected", "cancelled"),
				optionId: opt(str({ max: 200 })),
				answer: opt(str({ max: 10000 })),
			}),
			AcpSessionState,
		),
		/** Responds to a live `elicitation/create` form prompt. */
		respondElicitation: method(
			obj({
				requestId: str({ min: 1, max: 200 }),
				action: oneOf("accept", "decline", "cancel"),
				content: opt(map(union([str(), bool(), num()]))),
			}),
			AcpSessionState,
		),
		/** Switches the active model on the ACP session. */
		setModel: method(obj({ model: str({ min: 1, max: 200 }) }), AcpSessionState),
		/** Switches the active mode on the ACP session. */
		setMode: method(obj({ mode: str({ min: 1, max: 100 }) }), AcpSessionState),
		/** Sets an ACP config option (`thought_level`, `thinking`, `model`, `mode`, etc.). */
		setOption: method(
			obj({ configId: str({ min: 1, max: 200 }), value: str({ min: 1, max: 500 }) }),
			AcpSessionState,
		),
		/** Refreshes models/modes/configOptions from the underlying provider/agent. */
		refreshModels: method(obj({}), AcpSessionState),
		/** Explicitly connects/resumes the ACP session (`session/resume`, falling back to `session/load`). */
		resume: method(obj({}), AcpSessionState),
		/** Forks the ACP session when advertised by the agent (`session/fork`), creating a new session Thing. */
		fork: method(obj({}), obj({ acpSessionId: str(), thing: opt(str()), workspace: opt(str()) })),
		/** Lists side-effect-free Git checkpoints captured for this ACP session's working folder. */
		listCheckpoints: method(obj({ limit: opt(int({ min: 1, max: 100 })) }), arr(AcpCheckpoint)),
		/** Captures a manual side-effect-free Git checkpoint of this ACP session's working folder. */
		createCheckpoint: method(obj({ label: opt(str({ max: 200 })) }), union([AcpCheckpoint, nul()])),
		/** Rewinds this ACP session's Git working tree to a previously captured checkpoint tree hash. */
		restoreCheckpoint: method(obj({ id: str({ min: 1, max: 120 }) }), AcpCheckpoint),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["session", "summary", "localMode", "listCheckpoints"],
			atLeast: viewer,
		},
		stop: { label: messages.message("tickStop"), gives: ["read", "cancel"], atLeast: viewer },
		operate: {
			label: messages.message("tickOperate"),
			gives: [
				"stop",
				"prompt",
				"handoff",
				"reviewExisting",
				"sendExisting",
				"localReview",
				"keepLocal",
				"disableLocal",
				"proposals",
				"decide",
				"respondPermission",
				"respondElicitation",
				"setModel",
				"setMode",
				"setOption",
				"refreshModels",
				"resume",
				"fork",
				"createCheckpoint",
				"restoreCheckpoint",
			],
			atLeast: participant,
		},
	},
});

export type AcpSessionId = IdOf<typeof AcpSessionKind>;
export const AcpSessionId = str<AcpSessionId>({ min: 1, max: 200 });

/** Empty usage metrics helper. */
export function emptyUsageMetrics(): AcpUsageMetrics {
	return {
		inputTokens: 0,
		outputTokens: 0,
		cachedTokens: 0,
		contextUsed: 0,
		contextSize: 0,
		costUsd: 0,
		tokensPerSecond: 0,
		durationMs: 0,
	};
}

/** Empty capabilities helper. */
export function emptyCapabilities(): AcpCapabilities {
	return {
		protocolVersion: 0,
		loadSession: false,
		resumeSession: false,
		forkSession: false,
		closeSession: false,
	};
}
