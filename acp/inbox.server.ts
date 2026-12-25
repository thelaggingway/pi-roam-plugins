// Native Pi Roam Inbox for pending ACP permission/elicitation prompts:
// - Pure mapping helpers (snapshot extraction, exact prompt identity checks, approval input building, answer schema
//   validation, live-response planning), used by the server facet and tests.
// - `AcpInbox`: raises one keyed request per live prompt as a trusted plugin source with explicit recipients
//   (strict Antigravity single owner), follows `RequestOutcomeOf`, and applies a resolved answer to the live ACP
//   prompt only after re-checking the answerer's current authorization and the exact live prompt identity
//   (session, ACP session id, prompt request id, origin timestamp, and prompt contents). Stale actions can never
//   approve or cancel anything. No auto-approval: requests are answered only by authorized people in their own
//   Inbox; declines, expiries and stale answers never touch the live ACP prompt.

import {
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	callerKeyOf,
	checkValue,
	type PersonId,
	type PiRoamPrincipal,
	type PluginName,
	type Reference,
	type RequestId,
	until,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { RequestOutcomeOf, raiseAsServer, Things } from "@earendil-works/pi-roam/v1/server";
import { isAntigravityBinary } from "./acp/harness.ts";
import type { AcpSessionState } from "./contract.ts";
import {
	type AcpApprovalAnswer,
	AcpApprovalAnswer as AcpApprovalAnswerSchema,
	type AcpApprovalInput,
	AcpApprovalRequest,
} from "./inbox.ts";
import type { AcpStore, StoredProviderRecord } from "./store.ts";

/** A live pending prompt snapshot taken while holding the session state, before raising the Inbox request. */
export type PendingPromptSnapshot = {
	readonly kind: "permission" | "elicitation";
	readonly requestId: string;
	readonly createdAt: number;
	readonly acpSessionId: string;
	readonly title: string;
	readonly description: string;
	readonly isInteraction: boolean;
	readonly options: readonly { readonly optionId: string; readonly name: string; readonly kind: string }[];
	readonly message: string;
	readonly fields: readonly AcpApprovalInput["fields"][number][];
};

/** Builds the Inbox input payload from a live session state's current pending prompt. */
export function pendingPromptOf(state: {
	readonly acpSessionId: string;
	readonly pendingPermission: {
		readonly requestId: string;
		readonly title: string;
		readonly description: string;
		readonly kind: string;
		readonly isInteraction: boolean;
		readonly options: readonly { readonly optionId: string; readonly name: string; readonly kind: string }[];
		readonly createdAt: number;
	} | null;
	readonly pendingElicitation: {
		readonly requestId: string;
		readonly message: string;
		readonly fields: readonly AcpApprovalInput["fields"][number][];
		readonly createdAt: number;
	} | null;
}): PendingPromptSnapshot | undefined {
	if (state.pendingElicitation) {
		const e = state.pendingElicitation;
		return {
			kind: "elicitation",
			requestId: e.requestId,
			createdAt: e.createdAt,
			acpSessionId: state.acpSessionId,
			title: "",
			description: "",
			isInteraction: false,
			options: [],
			message: e.message,
			fields: e.fields,
		};
	}
	if (state.pendingPermission) {
		const p = state.pendingPermission;
		return {
			kind: "permission",
			requestId: p.requestId,
			createdAt: p.createdAt,
			acpSessionId: state.acpSessionId,
			title: p.title,
			description: p.description,
			isInteraction: p.isInteraction,
			options: p.options,
			message: "",
			fields: [],
		};
	}
	return undefined;
}

/** Whether two snapshots are the exact same live prompt (session, id, origin timestamp and shown contents). */
export function samePrompt(a: PendingPromptSnapshot, b: PendingPromptSnapshot): boolean {
	if (a.kind !== b.kind || a.requestId !== b.requestId || a.createdAt !== b.createdAt) return false;
	if (a.acpSessionId !== b.acpSessionId) return false;
	return (
		a.title === b.title &&
		a.description === b.description &&
		a.isInteraction === b.isInteraction &&
		a.message === b.message &&
		JSON.stringify(a.options) === JSON.stringify(b.options) &&
		JSON.stringify(a.fields) === JSON.stringify(b.fields)
	);
}

/** Builds the Inbox input payload from the snapshot and session/provider metadata (bounded to the schema). */
export function approvalInputOf(args: {
	readonly snapshot: PendingPromptSnapshot;
	readonly session: string;
	readonly workspace: string;
	readonly providerId: string;
	readonly harness: AcpApprovalInput["harness"];
	readonly sessionName: string;
}): AcpApprovalInput {
	const clip = (value: string, max: number) => (value.length > max ? value.slice(0, max) : value);
	const s = args.snapshot;
	return {
		session: clip(args.session, 200),
		workspace: clip(args.workspace, 200),
		providerId: clip(args.providerId, 200),
		harness: args.harness,
		sessionName: clip(args.sessionName, 200),
		kind: s.kind,
		acpSessionId: clip(s.acpSessionId, 200),
		requestId: clip(s.requestId, 200),
		createdAt: s.createdAt,
		title: clip(s.title, TEXT_MAX),
		description: clip(s.description, TEXT_MAX),
		isInteraction: s.isInteraction,
		options: s.options.slice(0, LIST_MAX).map((o) => ({
			optionId: clip(o.optionId, SHORT_MAX),
			name: clip(o.name, SHORT_MAX),
			kind: clip(o.kind, SHORT_MAX),
		})),
		message: clip(s.message, TEXT_MAX),
		fields: s.fields.slice(0, LIST_MAX).map((f) => ({
			name: clip(f.name, SHORT_MAX),
			label: clip(f.label, SHORT_MAX),
			description: clip(f.description, TEXT_MAX),
			type: f.type,
			required: f.required,
			options: f.options.slice(0, LIST_MAX).map((o) => clip(o, SHORT_MAX)),
			allowOther: f.allowOther,
		})),
	};
}

/** Whether the currently-live prompt is the exact prompt the Inbox request was raised for. */
export function isSamePendingPrompt(
	live: PendingPromptSnapshot | undefined,
	raised: {
		readonly kind: "permission" | "elicitation";
		readonly requestId: string;
		readonly createdAt: number;
		readonly acpSessionId: string;
	},
): boolean {
	if (!live) return false;
	return (
		live.kind === raised.kind &&
		live.requestId === raised.requestId &&
		live.createdAt === raised.createdAt &&
		live.acpSessionId === raised.acpSessionId
	);
}

/** Validates an elicitation answer's content against the live form's schema. Returns undefined when invalid. */
export function validateElicitationContent(
	snapshot: PendingPromptSnapshot,
	answer: AcpApprovalAnswer,
): Record<string, string | boolean | number> | undefined {
	if (answer.action !== "accept") return undefined;
	const given = answer.content ?? {};
	const out: Record<string, string | boolean | number> = {};
	for (const field of snapshot.fields) {
		const value = given[field.name];
		if (value === undefined) {
			if (field.required) return undefined;
		} else {
			if (field.type === "boolean") {
				if (typeof value !== "boolean") return undefined;
			} else if (field.type === "number") {
				if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
			} else if (field.type === "enum") {
				if (typeof value !== "string" || !field.options.includes(value)) return undefined;
			} else if (typeof value !== "string") {
				return undefined;
			}
			out[field.name] = value;
		}
		if (field.allowOther) {
			const other = given[`${field.name}_other`];
			if (other !== undefined) {
				if (typeof other !== "string") return undefined;
				if (other !== "") out[`${field.name}_other`] = other;
			}
		}
	}
	return out;
}

/** A permission or elicitation answer accepted by the live check, ready for the supervisor. */
export type ApplyPlan =
	| {
			readonly kind: "permission";
			readonly answer:
				| { readonly outcome: "selected"; readonly optionId: string; readonly answer?: string }
				| { readonly outcome: "cancelled" };
	  }
	| {
			readonly kind: "elicitation";
			readonly answer: {
				readonly action: "accept" | "decline" | "cancel";
				readonly content?: Record<string, string | boolean | number>;
			};
	  };

/**
 * Turns a trusted Inbox answer into a live ACP answer ONLY when it matches the still-live prompt `live`.
 * Any mismatch (prompt replaced, answered elsewhere, cancelled, session closed, bad options, invalid form) yields
 * `undefined`: a stale action never approves or cancels anything.
 */
export function planLiveResponse(
	live: PendingPromptSnapshot | undefined,
	raised: {
		readonly kind: "permission" | "elicitation";
		readonly requestId: string;
		readonly createdAt: number;
		readonly acpSessionId: string;
	},
	answer: AcpApprovalAnswer,
): ApplyPlan | undefined {
	if (!live || !isSamePendingPrompt(live, raised)) return undefined;
	if (live.kind === "permission") {
		if (answer.action === "cancelled") {
			return { kind: "permission", answer: { outcome: "cancelled" } };
		}
		if (answer.action === "selected") {
			const optionId = answer.optionId ?? "";
			if (optionId === "" || !live.options.some((option) => option.optionId === optionId)) return undefined;
			return {
				kind: "permission",
				answer: {
					outcome: "selected",
					optionId,
					...(answer.answer !== undefined && answer.answer !== "" ? { answer: answer.answer } : {}),
				},
			};
		}
		return undefined;
	}
	if (answer.action === "accept") {
		const content = validateElicitationContent(live, answer);
		if (content === undefined) return undefined;
		return { kind: "elicitation", answer: { action: "accept", content } };
	}
	if (answer.action === "decline" || answer.action === "cancel") {
		return { kind: "elicitation", answer: { action: answer.action } };
	}
	return undefined;
}

/** Dependencies `AcpInbox` needs from the server facet (keeps `server.ts`/`supervisor.ts` decoupled). */
export type AcpInboxDeps = {
	readonly store: () => Reference<typeof AcpStore> | undefined;
	readonly runtimeHost: () =>
		| {
				root<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>, context: Context): Promise<T>;
		  }
		| undefined;
	readonly active: (sessionThing: string) => boolean;
	readonly respondPermission: (
		sessionThing: string,
		requestId: string,
		answer: Extract<ApplyPlan, { kind: "permission" }>["answer"],
		ctx: Ctx<PiRoamPrincipal>,
	) => Promise<AcpSessionState>;
	readonly respondElicitation: (
		sessionThing: string,
		requestId: string,
		answer: Extract<ApplyPlan, { kind: "elicitation" }>["answer"],
		ctx: Ctx<PiRoamPrincipal>,
	) => Promise<AcpSessionState>;
};

type RaisedRecord = {
	readonly key: string;
	request: RequestId;
	readonly snapshot: PendingPromptSnapshot;
	readonly sessionThing: string;
};

const WHY = "The ACP agent is waiting for your decision on a live permission or input prompt.";
const TEXT_MAX = 20_000;
const SHORT_MAX = 400;
const LIST_MAX = 64;

/** A bounded, deterministic dedup key (FNV-1a 64-bit hex) for a prompt identity. */
function promptKey(sessionThing: string, snapshot: PendingPromptSnapshot): string {
	const text = `${sessionThing}|${snapshot.kind}|${snapshot.acpSessionId}|${snapshot.requestId}|${snapshot.createdAt}`;
	let hash = 0xcbf29ce484222325n;
	for (let i = 0; i < text.length; i++) {
		hash ^= BigInt(text.charCodeAt(i));
		hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
	}
	return `acp-inbox:${hash.toString(16)}`;
}

/**
 * Server-side coordinator for ACP Inbox requests. One per server (lives with the `acp` plugin's server facet).
 * Only trusted server code raises requests; each request's answer is followed through `RequestOutcomeOf` and applied
 * to the live ACP prompt after fresh authorization and exact live prompt identity checks.
 */
export class AcpInbox {
	readonly #deps: AcpInboxDeps;
	readonly #bySession = new Map<string, RaisedRecord>();
	readonly #stopped = new Set<string>();
	#retire(key: string) {
		this.#stopped.add(key);
		if (this.#stopped.size > 1024) {
			const oldest = this.#stopped.values().next().value;
			if (oldest) this.#stopped.delete(oldest);
		}
	}
	readonly #abort = new AbortController();
	#closed = false;

	constructor(deps: AcpInboxDeps) {
		this.#deps = deps;
	}

	/** Stops all in-memory tracking when the server facet closes (the persisted requests expire on their own). */
	close(): void {
		this.#closed = true;
		this.#abort.abort(new Error("acp inbox closed"));
		this.#bySession.clear();
		this.#stopped.clear();
	}

	/** Called after a session state is persisted: forgets cleared prompts and raises an Inbox request for a new one. */
	note(sessionThing: string, state: AcpSessionState): void {
		if (this.#closed) return;
		const pending = pendingPromptOf(state);
		const current = this.#bySession.get(sessionThing);
		if (!pending) {
			if (current) {
				this.#bySession.delete(sessionThing);
				this.#retire(current.key);
			}
			return;
		}
		const key = promptKey(sessionThing, pending);
		if (current?.key === key || this.#stopped.has(key)) return;
		if (current) {
			// A different prompt replaced any earlier one for this session.
			this.#retire(current.key);
			this.#bySession.delete(sessionThing);
		}
		const record: RaisedRecord = {
			key,
			request: "" as RequestId,
			snapshot: pending,
			sessionThing,
		};
		this.#bySession.set(sessionThing, record);
		void this.#raise(record).catch(() => {
			// Never let Inbox bookkeeping break a live ACP session.
			this.#forget(record);
		});
	}

	#context(): Context | undefined {
		if (this.#abort.signal.aborted) return undefined;
		return withAbortSignal(this.#abort.signal, BACKGROUND_CONTEXT);
	}

	#root<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		const host = this.#deps.runtimeHost();
		const context = this.#context();
		if (!host || !context) return Promise.reject(new Error("acp inbox: unavailable"));
		return host.root(fn, context);
	}

	#raise(record: RaisedRecord): Promise<void> {
		const store = this.#deps.store();
		if (!store || this.#closed) return Promise.resolve();
		return this.#root(async (ctx) => {
			const session = await store.getSession({ thing: record.sessionThing }, ctx);
			if (!session) {
				this.#forget(record);
				return;
			}
			const provider = await store.getProvider({ thing: session.providerId }, ctx);
			if (!provider) {
				this.#forget(record);
				return;
			}
			const things = await ctx.get(Things, {});
			try {
				const sessionName = (await things.nameOf({ thing: record.sessionThing as never }, ctx)) ?? "ACP session";
				// Never publish a prompt to the whole workspace or render a truncated approval.
				const recipient = provider.ownerPerson as PersonId;
				const rights = await things.answerOf(
					{
						workspace: session.workspace as WorkspaceId,
						thing: record.sessionThing as never,
						callerKey: callerKeyOf({ kind: "person", person: recipient }),
					},
					ctx,
				);
				if (!rights?.ticks.includes("operate") || this.#bySession.get(record.sessionThing) !== record) return;
				const input = approvalInputOf({
					snapshot: record.snapshot,
					session: record.sessionThing,
					workspace: session.workspace,
					providerId: session.providerId,
					harness: provider.harness,
					sessionName,
				});
				if (!samePrompt(input, record.snapshot)) return;
				const receipt = await raiseAsServer(
					things,
					AcpApprovalRequest,
					{
						workspace: session.workspace as WorkspaceId,
						input,
						why: WHY,
						by: { kind: "plugin", plugin: "acp" as PluginName, name: "inbox" },
						key: record.key,
						to: [recipient],
					},
					ctx,
				);
				if (this.#closed) return;
				if (this.#bySession.get(record.sessionThing) !== record) return;
				record.request = receipt.request;
				if (receipt.status !== "open") {
					this.#forget(record);
					return;
				}
				void this.#follow(record, receipt.request).catch(() => {
					this.#forget(record);
				});
			} finally {
				things.release();
			}
		});
	}

	#forget(record: RaisedRecord): void {
		if (this.#bySession.get(record.sessionThing) === record) {
			this.#bySession.delete(record.sessionThing);
			this.#retire(record.key);
		}
	}

	/** Follows one raised request's outcome and applies a resolved answer to the live ACP prompt. */
	#follow(record: RaisedRecord, request: RequestId): Promise<void> {
		const store = this.#deps.store();
		if (!store || this.#closed) return Promise.resolve();
		return this.#root(async (ctx) => {
			const ref = await ctx.get(RequestOutcomeOf, { request });
			let outcome: Awaited<typeof ref.outcome.value>;
			try {
				outcome = await until(ref.outcome, (value) => value.kind !== "open", ctx);
			} finally {
				ref.release();
			}
			try {
				if (this.#closed || outcome.kind !== "resolved") return;
				const answered = outcome.answers[0];
				if (!answered) return;
				const raw = answered.answer !== null && answered.answer !== undefined ? answered.answer : outcome.result;
				if (checkValue(AcpApprovalAnswerSchema, raw) !== undefined) return;
				await this.#apply(store, record, answered.person as PersonId, raw as AcpApprovalAnswer, ctx);
			} finally {
				this.#forget(record);
			}
		});
	}

	async #apply(
		store: Reference<typeof AcpStore>,
		record: RaisedRecord,
		person: PersonId,
		answer: AcpApprovalAnswer,
		ctx: Ctx<PiRoamPrincipal>,
	): Promise<void> {
		if (this.#closed) return;
		if (!this.#deps.active(record.sessionThing)) return;
		const session = await store.getSession({ thing: record.sessionThing }, ctx);
		if (!session) return;
		const provider = await store.getProvider({ thing: session.providerId }, ctx);
		if (!provider) return;
		// Strict single-owner re-check for Antigravity at the commit of the answer.
		if (provider.ownerPerson !== person || this.#bySession.get(record.sessionThing) !== record) return;
		{
			// Non-Antigravity: the answerer must still hold the session's operate tick now.
			const things = await ctx.get(Things, {});
			try {
				const reply = await things.answerOf(
					{
						workspace: session.workspace as WorkspaceId,
						thing: record.sessionThing as never,
						callerKey: callerKeyOf({ kind: "person", person }),
					},
					ctx,
				);
				if (!reply || !reply.ticks.includes("operate")) return;
			} finally {
				things.release();
			}
		}
		// Exact live prompt identity check against the session's current persisted state.
		// A replaced, answered-elsewhere or cancelled prompt yields no plan: stale actions can never apply.
		const live = pendingPromptOf(session.session);
		if (!live || !samePrompt(live, record.snapshot)) return;
		const plan = planLiveResponse(live, record.snapshot, answer);
		if (!plan || this.#bySession.get(record.sessionThing) !== record) return;
		try {
			if (plan.kind === "permission") {
				await this.#deps.respondPermission(record.sessionThing, live.requestId, plan.answer, ctx);
			} else {
				await this.#deps.respondElicitation(record.sessionThing, live.requestId, plan.answer, ctx);
			}
		} catch {
			// The live ACP prompt was already answered, cancelled or its process closed: ignore.
		}
	}
}

/** Whether a provider is treated as Antigravity (strict single-owner policy). */
export function isAntigravityProvider(
	provider: Pick<StoredProviderRecord, "harness" | "binaryPath" | "info">,
): boolean {
	return provider.harness === "antigravity" || provider.info.isAntigravity || isAntigravityBinary(provider.binaryPath);
}
