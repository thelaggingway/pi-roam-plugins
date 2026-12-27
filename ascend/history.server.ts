import {
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	callerKeyOf,
	type FacetHost,
	forbidden,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
	type SessionId,
	sleep,
	uuidv7,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, OwnerAccess, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { redactSecrets } from "../acp/acp/redact.ts";
import { AcpSmartHook, readAcp, renameAcp } from "../acp/smart.server.ts";
import { SmartEngine } from "./agent-triage.ts";
import { readPi, renamePi } from "./history-pi.server.ts";
import { defaults } from "./smart-config.ts";
import { classifyChanges, validSmart } from "./smart-policy.ts";
import { resolveTitleModel } from "./smart-title.server.ts";
import { type TitleModel, titleIssues } from "./smart-title.ts";
import { TriageStore } from "./triage.server.ts";
import { smartAccess } from "./triage-agent.server.ts";

type Root = Ctx<PiRoamPrincipal>;
type Target = { person: PersonId; session: SessionId; acp: boolean };
type Request = {
	previewWorker?: SessionId;
	includeAcpNames?: boolean;
	id: string;
	acp: boolean;
	engine: string;
	titles: boolean;
	labels: boolean;
};
const stale = () => invalid("args", "Thread or rules changed. Preview again.");
const denied = () => forbidden("Only private sessions belonging to the Pi owner are eligible.");
function asOwner<T>(runtime: ServerRuntime, root: Root, person: PersonId, fn: (client: Root) => Promise<T>) {
	return runtime.host.root(fn, root, { principal: { kind: "person", person, name: "Owner" } });
}
async function authorize(root: Root, target: Target) {
	const { session, person, acp } = target;
	if (!(await root.get(OwnerAccess, { callerKey: callerKeyOf({ kind: "person", person }) })).owner.value)
		throw denied();
	if (!acp && (await smartAccess(session, root)).person !== person) throw denied();
}
async function read(runtime: ServerRuntime, root: Root, target: Target) {
	await authorize(root, target);
	return asOwner(runtime, root, target.person, (client) => (target.acp ? readAcp : readPi)(client, target.session));
}
async function inspect(root: Root, { person, session }: Target) {
	return (await root.get(TriageStore, {})).inspectSmart({ person, session }, root);
}
type Snapshot = Awaited<ReturnType<typeof inspect>>;
function equal(a: string[], b: string[]) {
	return JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
}
async function infer(
	root: Root,
	engine: SessionId,
	input: { excerpt: string; labelContext?: string; choice?: TitleModel; labelChoice?: TitleModel; rules?: string },
) {
	const remote = await root.get(SmartEngine, { session: engine });
	return remote.infer(input, root);
}
// A review worker is never a new conversation or a change to the automation configuration.
async function checkWorker(root: Root, person: PersonId, engine: SessionId, local: boolean) {
	const access = await smartAccess(engine, root);
	if (access.person !== person) throw denied();
	if (local) {
		const device = (await root.get(OneThing, { kind: ThisDevice.name })).thing.value;
		if (!device || (await access.locationOf(engine))?.machine !== device)
			throw invalid("args", "Select a private Pi session on This device.");
	}
}
async function suggest(
	runtime: ServerRuntime,
	root: Root,
	target: Target,
	state: Snapshot,
	thread: { name: string; seed: string; excerpt: string; labelContext?: string },
	options: { titles: boolean; labels: boolean },
	request = infer,
	previewWorker?: SessionId,
) {
	const cfg = validSmart(state.json) ?? defaults;
	const { person, session, acp } = target;
	const notes: string[] = [];
	const output = { title: "", labels: state.labels, suggested: undefined as string[] | undefined, notes };
	if (!thread.excerpt) {
		notes.push("No completed exchange.");
		return output;
	}
	const titles = options.titles && !!thread.seed && thread.seed === thread.name;
	if (options.titles && !titles) notes.push("Existing custom title kept.");
	const choice = titles
		? await asOwner(runtime, root, person, (client) => resolveTitleModel(client, person, cfg))
		: undefined;
	const labelChoice =
		options.labels && cfg.model
			? await asOwner(runtime, root, person, (client) => resolveTitleModel(client, person, cfg))
			: undefined;
	if (titles && !choice) notes.push("Select a utility model in Smart Settings (or @qwen4-bless in Composer).");
	if (!options.labels && !choice) return output;
	if (acp && !cfg.engine) throw invalid("args", "Select a private local Pi worker first.");
	const engine = (previewWorker || cfg.engine || session) as SessionId;
	await checkWorker(root, person, engine, !!(previewWorker || cfg.engine));
	const result = await request(root, engine, {
		excerpt: redactSecrets(
			thread.name === thread.seed && !thread.excerpt.includes(thread.seed)
				? `Original conversation name: ${thread.seed}\n${thread.excerpt}`
				: thread.excerpt,
		)
			.slice(0, 2000)
			.toWellFormed(),
		...(choice ? { choice } : {}),
		...(labelChoice ? { labelChoice } : {}),
		...(options.labels ? { labelContext: thread.labelContext, rules: JSON.stringify({ ...cfg, labels: true }) } : {}),
	});
	if (!result.ready) {
		notes.push(
			previewWorker || cfg.engine
				? "The preview worker is no longer ready. Go back and choose a private Pi session that just answered."
				: "This session is asleep. Go back and choose a recently active Pi session under Preview worker.",
		);
		return output;
	}
	if (choice) {
		if (!result.title)
			notes.push(
				result.titleIssue
					? titleIssues[result.titleIssue]
					: "Qwen did not return a title. Check the preview worker.",
			);
		else if (result.title !== thread.name) output.title = result.title;
	}
	if (options.labels) {
		if (!result.labels)
			notes.push(
				labelChoice
					? "Smart labeler did not return labels. Check the configured utility model or TypeSafe provider."
					: "Jev unavailable. Check the TypeSafe provider or select a utility model in Smart Settings.",
			);
		else {
			const enabled = new Set(cfg.rules.filter((r) => r.enabled).map((r) => r.name));
			const suggested = [...new Set(result.labels.filter((label) => enabled.has(label)))].slice(0, cfg.limit);
			output.labels = classifyChanges(state.labels, state.automatic, state.blocked, suggested).labels;
			if (!equal(output.labels, state.labels)) output.suggested = suggested;
		}
	}
	return output;
}
type Proposal = {
	target: Target;
	state: Snapshot;
	name: string;
	revision: string;
	title: string;
	includeAcpNames?: boolean;
	suggested?: string[];
	nextLast?: number;
	expires: number;
};
async function apply(runtime: ServerRuntime, root: Root, proposal: Proposal, manualPreview: boolean) {
	const { target, state, name, revision, title, suggested } = proposal;
	const { person, session, acp } = target;
	const current = await read(runtime, root, target);
	if (
		current.name !== name ||
		current.revision !== revision ||
		JSON.stringify(await inspect(root, target)) !== JSON.stringify(state)
	)
		throw stale();
	if (title) {
		if (
			(current.seed !== name && !(acp && manualPreview && proposal.includeAcpNames)) ||
			!(await asOwner(runtime, root, person, (c) => (acp ? renameAcp : renamePi)(c, session, name, title)))
		)
			throw stale();
	}
	if (suggested)
		await (await root.get(TriageStore, {})).applySmart(
			{
				person,
				session,
				json: state.json,
				entry: state.last,
				...(acp && proposal.nextLast !== undefined ? { nextLast: proposal.nextLast } : {}),
				suggested,
				manualPreview,
			},
			root,
		);
}
export function createHistory(runtime: ServerRuntime, person: PersonId, request = infer) {
	// Keep only proposed changes, never excerpts. Tokens are scoped to the requesting person and hold.
	const pending = new Map<string, Proposal>();
	return {
		previewReady: ({ session }: { session: SessionId }, ctx: Context) =>
			runtime.host.root(async (root) => {
				await checkWorker(root, person, session, true);
				// No choice, rules or content: the bridge checks readiness without calling a provider.
				return (await infer(root, session, { excerpt: "" })).ready;
			}, ctx),
		previewSmart: (args: Request, ctx: Context) =>
			runtime.host.root(async (root) => {
				const target = { person, session: args.id as SessionId, acp: args.acp };
				const thread = await read(runtime, root, target);
				const includeAcpNames = !!(args.acp && args.titles && args.includeAcpNames);
				if (includeAcpNames) thread.seed = thread.name;
				const state = await inspect(root, target);
				if ((validSmart(state.json)?.engine ?? "") !== args.engine) throw stale();
				const { title, labels, suggested, notes } = await suggest(
					runtime,
					root,
					target,
					state,
					thread,
					args,
					request,
					args.acp ? undefined : args.previewWorker,
				);
				for (const [key, item] of pending) if (item.expires < Date.now()) pending.delete(key);
				const token = title || suggested ? uuidv7() : "";
				if (token) {
					if (pending.size >= 1000) throw invalid("args", "Apply the current batch first.");
					pending.set(token, {
						includeAcpNames,
						target,
						state,
						name: thread.name,
						revision: thread.revision,
						title,
						suggested,
						expires: Date.now() + 3600000,
					});
				}
				return { name: thread.name, title, labels, token, note: notes.join(" ") };
			}, ctx),
		applyPreview: ({ token }: { token: string }, ctx: Context) =>
			runtime.host.root(async (root) => {
				const item = pending.get(token);
				pending.delete(token);
				if (!item || item.expires < Date.now()) throw stale();
				await apply(runtime, root, item, true);
				return null;
			}, ctx),
	};
}
export async function automaticPi(
	runtime: ServerRuntime,
	root: Root,
	session: SessionId,
	args: { entry: number; seed: string; excerpt: string },
) {
	const { person, store } = await smartAccess(session, root);
	const { due, json } = await store.smartState({ person, session, entry: args.entry }, root);
	const cfg = validSmart(json);
	if (!due || !cfg || cfg.engine === session) return null;
	const target = { person, session, acp: false };
	const state = await inspect(root, target);
	if (state.last !== args.entry || state.json !== json) return null;
	const info = (await root.get(Workspace, { workspace: session })).info.value;
	if (!info.present) return null;
	const history = cfg.labels ? await asOwner(runtime, root, person, (c) => readPi(c, session)) : undefined;
	if (history && history.answerId !== args.entry) return null;
	const { title, suggested } = await suggest(
		runtime,
		root,
		target,
		state,
		history ?? { ...args, name: info.name },
		cfg,
	);
	if (!title && !suggested) return null;
	await authorize(root, target);
	if (JSON.stringify(await inspect(root, target)) !== JSON.stringify(state)) return null;
	if (title) await asOwner(runtime, root, person, (c) => renamePi(c, session, info.name, title));
	if (suggested) await store.applySmart({ person, session, json, entry: args.entry, suggested }, root);
	return null;
}
async function wakeEngine(runtime: ServerRuntime, root: Root, person: PersonId, engine: SessionId) {
	try {
		const check = await infer(root, engine, { excerpt: "" });
		if (check.ready) return true;
	} catch {
		return false;
	}
	try {
		await asOwner(runtime, root, person, async (owner) => {
			const conv = await owner.get(AgentConversation, { session: engine, conversation: ROOT_MAIN });
			if (!conv.submit) return;
			await conv.submit(
				{
					parts: ["Reply only with Ready. Do not use tools."],
					whenBusy: "followUp",
					requestId: uuidv7(),
				},
				owner,
			);
		});
		for (let i = 0; i < 16; i++) {
			await sleep(500, root);
			const check = await infer(root, engine, { excerpt: "" }).catch(() => ({ ready: false }));
			if (check.ready) return true;
		}
	} catch {
		// Best-effort wake; never fail the user's ACP turn.
	}
	return false;
}

export function serveAcpAutomation(host: FacetHost<PiRoamPrincipal>) {
	host.serve(AcpSmartHook, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		return {
			completed: async ({ person, id, revision }) => {
				const run = runtime.value;
				void run.host
					.root(async (root) => {
						const target = { person, session: id as SessionId, acp: true };
						const state = await inspect(root, target);
						const cfg = validSmart(state.json);
						if (!cfg?.acp || !cfg.engine || (!cfg.labels && !cfg.titles)) return;
						const thread = await read(run, root, target);
						if (thread.revision !== revision) return;
						const needsTitle = cfg.titles && thread.seed !== "" && thread.seed === thread.name;
						const needsInitialLabel = cfg.labels && state.last < 0;
						const cadenceDue = (thread.turns - 1) % 5 === 0;
						if (!cadenceDue && !needsTitle && !needsInitialLabel) return;
						const awake = await wakeEngine(run, root, person, cfg.engine as SessionId);
						if (!awake) return;
						const { title, suggested } = await suggest(run, root, target, state, thread, cfg);
						if (title || suggested)
							await apply(
								run,
								root,
								{
									target,
									state,
									name: thread.name,
									revision,
									title,
									suggested,
									nextLast: thread.turns,
									expires: 0,
								},
								false,
							);
					}, BACKGROUND_CONTEXT)
					.catch(() => {});
				return null;
			},
		};
	});
}
