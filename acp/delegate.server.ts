// Server-side helpers for launching and managing user-approved, scoped ACP/Pi child sessions.
// Everything runs through public Pi Roam APIs with the caller's own Ctx<PiRoamPrincipal>:
// no owner credentials, no ACL changes, no permission grants, and no implicit fallbacks.

import { createHash } from "node:crypto";
import {
	type Ctx,
	forbidden,
	invalid,
	NO_THING,
	type PiRoamPrincipal,
	type SessionId,
	ShareList,
	sessionOf,
	type ThingId,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import { type ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { listOffers } from "@earendil-works/pi-roam/v1/server/providers";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { isAcp, type Preset, Presets } from "../composer/presets.ts";
import { maxPrompt } from "./attachments.ts";
import {
	type AcpProviderId,
	type AcpProviderInfo,
	AcpProviderKind,
	type AcpSessionId,
	AcpSessionKind,
	type AcpSessionState,
	type PiPlacement,
} from "./contract.ts";
import { sessionIdPattern } from "./existing.ts";
import { checkFleetOwner, preparePlacement } from "./placement.server.ts";

/** A scoped child created by an approved delegation. */
export interface Child {
	readonly kind: "pi" | "acp";
	readonly id: string;
	readonly workspace: string;
}

/** Latest final assistant text only; thinking, tool calls, tool results and system text are never returned. */
export interface ChildRead {
	readonly status: string;
	readonly reply: string;
}

const NAME_MAX = 200;
const FOLDER_MAX = 1000;
const MAX_REPLY_CHARS = 4000;
const TRANSCRIPT_PAGE = 40;

function requirePerson(ctx: Ctx<PiRoamPrincipal>): void {
	if (ctx.principal?.kind !== "person") throw forbidden("Delegation requires a signed-in person.");
}

function hasControl(text: string): boolean {
	for (let index = 0; index < text.length; index++) {
		const code = text.charCodeAt(index);
		if (code < 0x20 || code === 0x7f) return true;
	}
	return false;
}

function cleanName(raw: string): string {
	const name = raw.trim();
	if (name.length === 0 || name.length > NAME_MAX || hasControl(name)) {
		throw invalid("args", "A valid child name is required.");
	}
	return name;
}

function cleanPrompt(raw: string): string {
	const text = raw.trim();
	if (text.length === 0 || text.length > maxPrompt) {
		throw invalid("args", "A non-empty prompt within bounds is required.");
	}
	return text;
}

function cleanFolder(raw: string): string {
	const folder = raw.trim();
	if (folder.length === 0 || folder.length > FOLDER_MAX || hasControl(folder)) {
		throw invalid("args", "An approved folder is required for an ACP child.");
	}
	return folder;
}

function clipReply(text: string): string {
	if (text.length <= MAX_REPLY_CHARS) return text;
	const suffix = "\n…[truncated]";
	return `${text.slice(0, MAX_REPLY_CHARS - suffix.length).replace(/[\uD800-\uDBFF]$/u, "")}${suffix}`;
}

function validateChild(child: Child): Child {
	if (child.kind !== "pi" && child.kind !== "acp") throw invalid("args", "Unknown child kind.");
	if (typeof child.id !== "string" || child.id.trim() === "" || child.id.length > 200) {
		throw invalid("args", "Invalid child id.");
	}
	if (typeof child.workspace !== "string" || child.workspace.trim() === "" || child.workspace.length > 200) {
		throw invalid("args", "Invalid child workspace.");
	}
	return child;
}

interface PiAssistantMessage {
	readonly role?: unknown;
	readonly stopReason?: unknown;
	readonly content?: unknown;
}

interface PiEntry {
	readonly kind?: unknown;
	readonly model?: unknown;
	readonly message?: unknown;
}

/** Latest final assistant text of a Pi Durable entry; never thinking, tool calls/results or system text. */
function piFinalAssistantText(entry: unknown): string | null {
	if (typeof entry !== "object" || entry === null) return null;
	const rec = entry as PiEntry;
	if (rec.kind !== "pi.assistant") return null;
	const rawMessages = Array.isArray(rec.model) ? rec.model : rec.message !== undefined ? [rec.message] : [];
	let text = "";
	let sawAssistant = false;
	for (const raw of rawMessages) {
		if (typeof raw !== "object" || raw === null) continue;
		const msg = raw as PiAssistantMessage;
		if (msg.role !== "assistant") continue;
		sawAssistant = true;
		// Only a completed final answer: a step still calling tools or a failed/aborted message is not final.
		if (msg.stopReason !== "stop") return null;
		const content = msg.content;
		if (typeof content === "string") {
			text += content;
			continue;
		}
		if (!Array.isArray(content)) continue;
		for (const part of content) {
			if (typeof part === "string") {
				text += part;
				continue;
			}
			if (typeof part !== "object" || part === null) continue;
			const p = part as { readonly type?: unknown; readonly text?: unknown };
			if (p.type === "toolCall" || p.type === "toolResult") return null;
			if (p.type === "thinking" || p.type === "image") continue;
			if (p.type === "text" && typeof p.text === "string") {
				const piece = p.text.trim();
				if (piece !== "" && !piece.startsWith("<sender ")) text += `${text ? "\n\n" : ""}${piece}`;
			}
		}
	}
	if (!sawAssistant) return null;
	const trimmed = text.trim();
	return trimmed === "" ? null : trimmed;
}

function acpFinalAssistantText(state: AcpSessionState): string {
	for (let index = state.transcript.length - 1; index >= 0; index--) {
		const item = state.transcript[index];
		if (!item || item.role !== "assistant" || item.status !== "done") continue;
		const text = item.text.trim();
		if (text !== "") return text;
	}
	return "";
}

async function resolvePreset(ctx: Ctx<PiRoamPrincipal>, raw: string) {
	const alias = raw.trim().replace(/^@/, "");
	if (alias === "" || alias.length > 100) throw invalid("args", "A preset @alias is required.");
	const pref = await ctx.get(MyPreferences, { key: Presets.name });
	try {
		const all = readPreferenceValue(Presets, pref.current.value);
		const match = all.find((preset) => preset.alias === alias);
		if (!match) throw invalid("args", `Unknown preset "${raw}".`);
		return match;
	} finally {
		pref.release();
	}
}

export async function piModelChoice(
	ctx: Ctx<PiRoamPrincipal>,
	workspace: WorkspaceId,
	preset: {
		readonly alias: string;
		readonly provider: string;
		readonly model: string;
		readonly thinking: ModelChoice["thinking"];
	},
): Promise<ModelChoice> {
	const sm = await ctx.get(SessionModels, { workspace, agents: "new" });
	try {
		await until(sm.complete, (done) => done === true, ctx);
		const listed = sm.providers.value;
		const candidates: ProviderId[] =
			preset.provider === ""
				? [...listed]
				: listed.includes(preset.provider as ProviderId)
					? [preset.provider as ProviderId]
					: [];
		for (const provider of candidates) {
			const choice: ModelChoice = {
				provider,
				model: preset.model as ModelChoice["model"],
				thinking: preset.thinking,
			};
			if (await listOffers(sm, choice, ctx)) return choice;
		}
		throw invalid("args", `Preset @${preset.alias} is not offered in this workspace.`);
	} finally {
		sm.release();
	}
}

type Root = Ctx<PiRoamPrincipal>;
async function withPiSubmit<T>(
	ctx: Root,
	session: SessionId,
	run: (submit: (text: string, requestId: string) => Promise<null>) => Promise<T>,
) {
	const conv = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN });
	try {
		if (!conv.submit) throw forbidden("Cannot send to this Pi thread.");
		return await run((text, requestId) => conv.submit!({ parts: [text], whenBusy: "followUp", requestId }, ctx));
	} finally {
		conv.release();
	}
}

function submitPiPrompt(ctx: Root, session: SessionId, text: string) {
	return withPiSubmit(ctx, session, (submit) => submit(text, uuidv7()));
}

type Source = { thing: string; provider: string; person: string; signIn: string };
type Report = { session: string; text: string };
type Status = "accepted" | "denied" | "unknown";
const digest = (...fields: unknown[]) => createHash("sha256").update(JSON.stringify(fields)).digest("hex");
const unavailable = () => forbidden("Cannot review this Pi thread. Check the destination and your permissions.");

async function destination(ctx: Root, session: SessionId) {
	const ws = await ctx.get(Workspace, { workspace: session });
	try {
		const info = ws.info.value;
		if (!info.present || info.kind !== SessionWorkspace.name || info.workspace !== session) throw unavailable();
		const shares = await ctx.get(ShareList, { workspace: session, thing: NO_THING });
		try {
			const watch = await shares.list.watch(ctx);
			try {
				const parties = watch.value.rows
					.map(({ party }) => party)
					.filter((p) => p.kind !== "agent" || p.session !== session);
				const sole = parties[0];
				const shared =
					!info.private ||
					parties.length !== 1 ||
					sole?.kind !== "person" ||
					ctx.principal?.kind !== "person" ||
					sole.person !== ctx.principal.person;
				return {
					name: info.name,
					shared,
					revision: digest(info.name, info.private, parties.map((p) => JSON.stringify(p)).sort()),
				};
			} finally {
				await watch.stop();
			}
		} finally {
			shares.release();
		}
	} finally {
		ws.release();
	}
}

// Per server facet; no report text retained. On expiry/reload old IDs cannot authorize a fresh send.
export class ExistingHandoffs {
	private readonly reviews = new Map<
		string,
		{ binding: string; revision: string; expires: number; status?: Status }
	>();

	async review(ctx: Root, source: Source, { session, text }: Report) {
		requirePerson(ctx);
		if (!sessionIdPattern.test(session) || !text.trim() || text.length > 20000)
			throw invalid("args", "Check the Pi session ID and message.");
		const id = session as SessionId;
		const { name, shared, revision } = await withPiSubmit(ctx, id, () => destination(ctx, id)).catch(() => {
			throw unavailable();
		});
		const now = Date.now();
		for (const [key, entry] of this.reviews) if (entry.expires <= now) this.reviews.delete(key);
		if (this.reviews.size >= 512) throw invalid("args", "Too many recent reviews. Wait five minutes.");
		const requestId = uuidv7();
		this.reviews.set(requestId, { binding: digest(source, session, text), revision, expires: now + 300000 });
		return { session, name, shared, requestId };
	}

	async send(
		ctx: Root,
		source: Source,
		{ session, text, requestId }: Report & { requestId: string },
	): Promise<{ status: Status; requestId: string }> {
		requirePerson(ctx);
		const entry = this.reviews.get(requestId);
		if (!entry || entry.binding !== digest(source, session, text)) return { requestId, status: "denied" };
		if (entry.status) return { requestId, status: entry.status };
		// Claim synchronously before any await. A racing or uncertain send is never resubmitted.
		entry.status = "unknown";
		let attempted = false;
		try {
			const id = session as SessionId;
			await withPiSubmit(ctx, id, async (submit) => {
				const target = await destination(ctx, id);
				if (target.revision !== entry.revision || entry.expires <= Date.now()) throw unavailable();
				attempted = true;
				await submit(text, requestId);
			});
			entry.status = "accepted";
		} catch {
			entry.status = attempted ? "unknown" : "denied";
		}
		return { requestId, status: entry.status };
	}
}

async function piChildStatus(ctx: Ctx<PiRoamPrincipal>, session: SessionId): Promise<string> {
	const ws = await ctx.get(Workspace, { workspace: session });
	try {
		if (!ws.info.value.present) throw forbidden("Child session is not available.");
		if (!ws.activity) throw forbidden("Cannot read child session status.");
		const watch = await ws.activity.watch(ctx);
		try {
			const summary = watch.value.summary as { readonly run?: unknown } | null;
			const run = typeof summary?.run === "string" ? summary.run : "idle";
			return run === "busy" ? "running" : run;
		} finally {
			await watch.stop();
		}
	} finally {
		ws.release();
	}
}

/**
 * Launches one user-approved child from an exact preset alias and sends `prompt` to it.
 * `onCreated` runs once with the created child before the prompt is sent, so callers can
 * track (and stop/read) it while an ACP prompt waits for completion. `folder` is used
 * for host children only; Pi sessions are private regardless of placement.
 */
export async function launch(
	ctx: Ctx<PiRoamPrincipal>,
	workspace: WorkspaceId,
	name: string,
	preset: string,
	prompt: string,
	folder: string,
	onCreated: (child: Child) => void,
	expected?: Preset,
	reviewedMachine?: MachineId,
	placement?: PiPlacement,
	check: () => void = () => {},
): Promise<Child> {
	requirePerson(ctx);
	if (typeof onCreated !== "function") throw invalid("args", "onCreated callback is required.");
	const childName = cleanName(name);
	const promptText = cleanPrompt(prompt);
	const matched = await resolvePreset(ctx, preset);
	if (
		expected &&
		(expected.provider !== matched.provider ||
			expected.alias !== matched.alias ||
			expected.model !== matched.model ||
			expected.thinking !== matched.thinking ||
			expected.acpLevel !== matched.acpLevel)
	)
		throw invalid("args", "Preset changed. Review the new configuration before launching.");

	check();
	if (placement && (reviewedMachine || isAcp(matched)))
		throw invalid("args", "Fleet placement requires a native Pi preset without a host folder.");
	if (!isAcp(matched)) {
		const choice = await piModelChoice(ctx, workspace, matched);
		const ws = await ctx.get(Workspace, { workspace });
		let session: SessionId;
		try {
			if (!ws.makeWorkspace) throw forbidden("Cannot create a private child session here.");
			check();
			const location = placement
				? await preparePlacement(ctx, placement, check)
				: reviewedMachine
					? { machine: reviewedMachine, folder: cleanFolder(folder) }
					: null;
			if (placement) await checkFleetOwner(ctx);
			check();
			const made = await ws.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					name: childName,
					input: {
						shared: false,
						location: location ? { kind: "folder", location } : null,
						model: choice,
					},
				},
				ctx,
			);
			session = sessionOf(made.workspace);
		} finally {
			ws.release();
		}
		const child: Child = { kind: "pi", id: session, workspace: session };
		onCreated(child);
		check();
		await withPiSubmit(ctx, session, async (submit) => {
			if (placement) await checkFleetOwner(ctx);
			check();
			return submit(promptText, uuidv7());
		});
		return child;
	}

	const providerId = matched.provider.slice("acp:".length).trim();
	if (providerId === "") throw invalid("args", "ACP preset has no provider.");
	const approvedFolder = cleanFolder(folder);
	const provider = await ctx.get(AcpProviderKind.contract, {
		workspace,
		thing: providerId as unknown as ThingId,
	});
	let info: AcpProviderInfo | undefined;
	try {
		info = provider.info?.value;
	} finally {
		provider.release();
	}
	if (!info) throw forbidden("ACP provider is not readable.");
	const model = info.models.find((entry) => entry.id === matched.model);
	if (!model) throw invalid("args", `ACP model ${matched.model} is not offered by this provider.`);
	const level = matched.acpLevel ?? "";
	// Vibe can advertise its choices only on the session's thinking option.
	// A model-specific list, even an empty one, always wins.
	const levels =
		model.thoughtLevels ??
		(info.harness === "mistral-vibe"
			? info.configOptions
					.find((c) => c.category === "thought_level" || c.id === "thinking")
					?.choices.map((c) => c.value)
			: undefined);
	if (level !== "" && !levels?.includes(level)) {
		throw invalid("args", `ACP thought level ${level} is not offered for ${matched.model}.`);
	}
	const ws = await ctx.get(Workspace, { workspace });
	let thingId: ThingId;
	try {
		if (!ws.makeThing) throw forbidden("Cannot create an ACP child here.");
		check();
		const made = await ws.makeThing(
			{
				kind: AcpSessionKind.name,
				name: childName,
				input: {
					providerId: providerId as AcpProviderId,
					folder: approvedFolder,
					model: matched.model,
					...(level !== "" ? { thoughtLevel: level } : {}),
				},
			},
			ctx,
		);
		thingId = made.thing;
	} finally {
		ws.release();
	}
	const child: Child = { kind: "acp", id: thingId, workspace };
	onCreated(child);
	const sess = await ctx.get(AcpSessionKind.contract, { workspace, thing: thingId });
	try {
		if (!sess.prompt) throw forbidden("Cannot prompt this ACP child.");
		check();
		await sess.prompt({ text: promptText }, ctx);
	} finally {
		sess.release();
	}
	return child;
}

/** Sends follow-up text to an existing child. ACP waits until the turn completes. */
export async function sendChild(ctx: Ctx<PiRoamPrincipal>, child: Child, text: string): Promise<void> {
	requirePerson(ctx);
	const target = validateChild(child);
	const message = cleanPrompt(text);
	if (target.kind === "pi") {
		await submitPiPrompt(ctx, target.id as SessionId, message);
		return;
	}
	const sess = await ctx.get(AcpSessionKind.contract, {
		workspace: target.workspace as WorkspaceId,
		thing: target.id as unknown as ThingId,
	});
	try {
		if (!sess.prompt) throw forbidden("Cannot prompt this ACP child.");
		await sess.prompt({ text: message }, ctx);
	} finally {
		sess.release();
	}
}

/** Stops a running child turn (never sends or grants anything). */
export async function stopChild(ctx: Ctx<PiRoamPrincipal>, child: Child): Promise<void> {
	requirePerson(ctx);
	const target = validateChild(child);
	if (target.kind === "pi") {
		const conv = await ctx.get(AgentConversation, {
			session: target.id as SessionId,
			conversation: ROOT_MAIN,
		});
		try {
			if (!conv.abort) throw forbidden("Cannot stop this Pi child.");
			await conv.abort(ctx);
		} finally {
			conv.release();
		}
		return;
	}
	const sess = await ctx.get(AcpSessionKind.contract, {
		workspace: target.workspace as WorkspaceId,
		thing: target.id as unknown as ThingId,
	});
	try {
		if (!sess.cancel) throw forbidden("Cannot stop this ACP child.");
		await sess.cancel({}, ctx);
	} finally {
		sess.release();
	}
}

/** Reads a child's status and bounded latest final assistant text (never thinking/tools/system). */
export async function readChild(ctx: Ctx<PiRoamPrincipal>, child: Child): Promise<ChildRead> {
	requirePerson(ctx);
	const target = validateChild(child);
	if (target.kind === "pi") {
		const session = target.id as SessionId;
		const status = await piChildStatus(ctx, session);
		const conv = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN });
		let reply = "";
		try {
			if (!conv.entries) throw forbidden("Cannot read this Pi child.");
			const page = await conv.entries({ order: "descending", limit: TRANSCRIPT_PAGE }, ctx);
			const items = Array.isArray(page.items) ? page.items : [];
			for (let index = items.length - 1; index >= 0; index--) {
				const text = piFinalAssistantText(items[index]);
				if (text !== null) {
					reply = clipReply(text);
					break;
				}
			}
		} finally {
			conv.release();
		}
		return { status, reply };
	}
	const sess = await ctx.get(AcpSessionKind.contract, {
		workspace: target.workspace as WorkspaceId,
		thing: target.id as unknown as ThingId,
	});
	try {
		const state = sess.session?.value;
		if (!state) throw forbidden("Cannot read this ACP child.");
		const reply = acpFinalAssistantText(state);
		return { status: state.status, reply: reply === "" ? "" : clipReply(reply) };
	} finally {
		sess.release();
	}
}

// Keep the branded id import used for type identity of ACP session ids.
export type { AcpSessionId };
