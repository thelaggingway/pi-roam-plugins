// Selections admit people and the server only. Project server rows through BOTH current workspace
// grants before exposing any name, relation or triage metadata to the worker.
import {
	allow,
	type CallerKey,
	type Ctx,
	callerKeyOf,
	constant,
	deny,
	type FacetHost,
	forbidden,
	invalid,
	isChordError,
	NO_THING,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	SelectionList,
	type SelectionRow,
	type SessionId,
	ShareList,
	sessionOf,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { OwnerAccess, ServerRuntime, SessionAccess, Things, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { AgentTriage, type Change, type GroupsArgs, type ListArgs, type Listed, SmartWorker } from "./agent-triage.ts";
import { EverySession } from "./contract.ts";
import { classify } from "./jev.ts";
import { ascendPlugin } from "./plugin.ts";
import { validSmart } from "./smart-policy.ts";
import { resolveTitleModel } from "./smart-title.server.ts";
import { sessionStatusOf } from "./tree.ts";
import { jevKey, TriageStore } from "./triage.server.ts";

type Root = Ctx<PiRoamPrincipal>;
const unavailable = () => forbidden("ascend: triage unavailable for this session");

async function solePerson(from: SessionId, root: Root): Promise<PersonId> {
	if ((await root.get(WorkspaceKindOf, { workspace: from })).kind.value !== SessionWorkspace.name) throw unavailable();
	const shares = await root.get(ShareList, { workspace: from, thing: NO_THING });
	const watch = await shares.list.watch(root);
	try {
		const others = watch.value.rows.filter(({ party }) => party.kind !== "agent" || party.session !== from);
		const sole = others[0];
		// Pi reports the inherited owner role in preference to the maker row on an owner's own session.
		if (
			others.length !== 1 ||
			!sole?.rowHere ||
			sole.party.kind !== "person" ||
			sole.by.kind !== "system" ||
			!(sole.by.as === "maker" || (sole.owner && sole.by.as === "owner"))
		)
			throw unavailable();
		return sole.party.person;
	} finally {
		await watch.stop();
	}
}

async function access(from: SessionId, root: Root) {
	const person = await solePerson(from, root);
	const things = await root.get(Things, {});
	const agent = callerKeyOf({ kind: "agent", session: from });
	const human = callerKeyOf({ kind: "person", person });
	async function permits(workspace: WorkspaceId, tick: "present" | "rename") {
		for (const callerKey of [agent, human]) {
			const answer = await things.answerOf({ workspace, thing: workspace, callerKey }, root);
			if (!answer?.ticks.includes(tick)) return false;
		}
		return true;
	}
	if (!(await permits(from, "present"))) throw unavailable();
	// Workspace visibility alone grants neither agent details nor machine access.
	async function readableAgent(session: SessionId, callerKey: CallerKey) {
		const ref = await root.get(SessionAccess, { session, callerKey });
		try {
			const answer = ref.answer.value;
			return answer?.ticks.includes("read") ? answer.agentThing : undefined;
		} finally {
			ref.release();
		}
	}
	async function locationOf(session: SessionId) {
		try {
			const thing = await readableAgent(session, agent);
			if (!thing || thing !== (await readableAgent(session, human))) return null;
			const held = await root.get(AgentKind.contract, { workspace: session, thing });
			const location = held.location.value;
			held.release();
			if (!location) return null;
			const { machine, folder } = location;
			const target = { workspace: session, thing: machine };
			const work = await things.answerOf({ ...target, callerKey: agent }, root);
			if (work?.implements !== Machine.name || !work.ticks.includes("work")) return null;
			const read = await things.answerOf({ ...target, callerKey: human }, root);
			if (read?.implements !== Machine.name || !read.ticks.includes("read")) return null;
			return { machine, folder, machineName: read.name };
		} catch (error) {
			if (isChordError(error, "forbidden") || isChordError(error, "unavailable")) return null;
			throw error;
		}
	}
	return { person, permits, locationOf };
}

async function visible(from: SessionId, permits: Awaited<ReturnType<typeof access>>["permits"], root: Root) {
	const selection = await root.get(SelectionList, {
		selection: EverySession.name,
		workspace: PI_WORKSPACE,
		screen: `${ascendPlugin.id("agent-list")}:${from}`,
	});
	const watch = await selection.list.watch(root);
	watch.start(async () => {});
	try {
		while (watch.value.moreAfter) await selection.more(root);
		const visible = new Map<SessionId, SelectionRow>();
		for (const row of watch.value.rows) {
			const id = sessionOf(row.row as WorkspaceId);
			if (await permits(id, "present")) visible.set(id, row);
		}
		return visible;
	} finally {
		await watch.stop();
	}
}

async function list(from: SessionId, args: ListArgs, root: Root) {
	const { person, permits, locationOf } = await access(from, root);
	const rows = await visible(from, permits, root);
	const data = await (await root.get(TriageStore, {})).snapshot({ person }, root);
	for (const { btw } of data.btwLinks) rows.delete(btw);
	const groups = new Map(data.groups.map((g) => [g.id, g.name]));
	const triage = new Map(data.rows.map((t) => [t.session, t]));
	const labels = new Map<SessionId, string[]>();
	for (const { session, label } of data.labels) {
		const bucket = labels.get(session) ?? [];
		bucket.push(label);
		labels.set(session, bucket);
	}
	const children = new Map<SessionId, SessionId[]>();
	for (const { session, parent } of data.rows) {
		if (!rows.has(session) || !rows.has(parent as SessionId)) continue;
		const bucket = children.get(parent as SessionId) ?? [];
		bucket.push(session);
		children.set(parent as SessionId, bucket);
	}
	const projects = new Map<WorkspaceId, boolean>();
	const sessions: Listed[] = [];
	const now = Date.now();
	const filterGroup = args.group?.toLowerCase();
	const filterMachine = args.machine?.toLowerCase();
	for (const [session, row] of rows) {
		const { name, parent: project, attention } = row;
		const kept = triage.get(session);
		const answeredAt = (row.summary as SessionSummary | null)?.answeredAt ?? 0;
		const state =
			attention === "needs-you"
				? "waiting"
				: attention === "working" || attention === "failed"
					? attention
					: "quiet";
		const status = sessionStatusOf({ id: session, name, project, projectName: "", state, answeredAt }, kept, now);
		const group = kept?.group ?? "";
		const tags = labels.get(session) ?? [];
		const groupName = groups.get(group) ?? "";
		const parent = kept?.parent as SessionId | undefined;
		const touchedAt = state === "working" ? now : row.touchedAt;
		if (
			(args.status && status !== args.status) ||
			(filterGroup !== undefined &&
				filterGroup !== group.toLowerCase() &&
				filterGroup !== groupName.toLowerCase()) ||
			(args.parent && (!rows.has(args.parent) || parent !== args.parent)) ||
			(args.sinceMs !== undefined && touchedAt < args.sinceMs) ||
			(args.untilMs !== undefined && touchedAt > args.untilMs) ||
			(args.label && !tags.some((tag) => tag.toLowerCase() === args.label?.toLowerCase())) ||
			(args.search && !name.toLowerCase().includes(args.search.toLowerCase()))
		)
			continue;
		if (!projects.has(project)) projects.set(project, await permits(project, "present"));
		const shown = projects.get(project) ? project : null;
		if (args.project && shown !== args.project) continue;
		const location = await locationOf(session);
		if (
			filterMachine &&
			filterMachine !== location?.machine.toLowerCase() &&
			filterMachine !== location?.machineName.toLowerCase()
		)
			continue;
		const settledAt = kept?.settledAt ?? 0;
		const snoozedUntil = kept?.snoozedUntil ?? 0;
		sessions.push({
			session,
			name,
			project: shown,
			touchedAt,
			machine: location?.machine ?? null,
			machineName: location?.machineName ?? null,
			folder: location?.folder ?? null,
			status,
			pinned: kept?.pinned ?? false,
			settled: settledAt > 0 && answeredAt <= settledAt,
			snoozed: snoozedUntil > now,
			snoozedUntil,
			group,
			groupName,
			labels: tags,
			parent: parent && rows.has(parent) ? parent : null,
			children: children.get(session) ?? [],
		});
	}
	// The source may have become shared during a long list.
	if ((await solePerson(from, root)) !== person) throw unavailable();
	return { sessions };
}

async function groups(from: SessionId, args: GroupsArgs, root: Root) {
	const { person, permits } = await access(from, root);
	const store = await root.get(TriageStore, {});
	if (args.action === "list") {
		const { groups } = await store.snapshot({ person, groupsOnly: true }, root);
		return { groups };
	}
	if (!(await permits(from, "rename"))) throw unavailable();
	const name = args.name?.trim();
	if (!name) throw invalid("args", "ascend: a group needs a name");
	const color = args.color ?? "gray";
	const { id } = await store.saveGroup({ person, name, color }, root);
	return { groups: [{ id, name, color }] };
}

async function change(from: SessionId, args: Change, root: Root) {
	const { person, permits } = await access(from, root);
	const { session } = args;
	const store = await root.get(TriageStore, {});
	const targets = args.kind === "nest" && args.parent ? [session, args.parent] : [session];
	for (const id of targets) {
		if (
			!(await permits(id, "rename")) ||
			(await root.get(WorkspaceKindOf, { workspace: id })).kind.value !== SessionWorkspace.name
		)
			throw unavailable();
	}
	if (await store.hasSideChat({ person, sessions: targets }, root)) throw unavailable();
	const key = { person, session };
	switch (args.kind) {
		case "labels":
			return store.editLabels({ ...key, add: args.add ?? [], remove: args.remove ?? [] }, root);
		case "pin":
			return store.set({ ...key, pinned: args.pinned }, root);
		case "settle":
			return store.set({ ...key, settled: args.settled }, root);
		case "snooze":
			return store.set({ ...key, snoozedUntil: args.until ?? 0 }, root);
		case "nest":
			return store.set({ ...key, parent: args.parent ?? "" }, root);
		case "group":
			return store.set({ ...key, group: args.group ?? "" }, root);
	}
}

async function smartAccess(from: SessionId, root: Root) {
	const { person, permits } = await access(from, root);
	if (
		!(await root.get(OwnerAccess, { callerKey: callerKeyOf({ kind: "person", person }) })).owner.value ||
		!(await permits(from, "rename"))
	)
		throw unavailable();
	const store = await root.get(TriageStore, {});
	if (await store.hasSideChat({ person, sessions: [from] }, root)) throw unavailable();
	return { store, person, session: from };
}
async function titleTarget(from: SessionId, seed: string, root: Root) {
	if (!seed) return;
	const ref = await root.get(Workspace, { workspace: from });
	const info = ref.info.value;
	if (info.present && info.name === seed) return withTicks(ref, "rename");
}
export function serveAgentTriage(host: FacetHost<PiRoamPrincipal>) {
	host.serve(
		SmartWorker,
		(_params, _principal, { from }, self) => {
			const runtime = self.registry(ServerRuntime);
			// Each permission is single-use, tied to this worker hold and the exact authorized configuration.
			let labelGrant: { entry: number; json: string } | undefined;
			let titleGrant: { entry: number; seed: string; json: string } | undefined;
			return {
				plan: ({ entry, seed }, ctx) =>
					runtime.value.host.root(async (root) => {
						const { store, person, session } = await smartAccess(from, root);
						const state = await store.smartState({ person, session, entry }, root);
						const cfg = validSmart(state.json);
						if (!state.due || !cfg) return { labels: false };
						const labels = cfg.labels && !!jevKey();
						if (labels) labelGrant = { entry, json: state.json };
						if (cfg.titles && (await titleTarget(from, seed, root))) {
							const model = await runtime.value.host.root((client) => resolveTitleModel(client, person), root, {
								principal: { kind: "person", person, name: "Owner" },
							});
							if (model) {
								titleGrant = { entry, seed, json: state.json };
								return { model, labels };
							}
						}
						return { labels };
					}, ctx),
				label: ({ entry, excerpt }, ctx) =>
					runtime.value.host.root(async (root) => {
						const { store, person, session } = await smartAccess(from, root);
						if (labelGrant?.entry !== entry) return null;
						const expected = labelGrant.json;
						labelGrant = undefined;
						const { last, json } = await store.smartState({ person, session }, root);
						const cfg = validSmart(json);
						const key = jevKey();
						if (expected !== json || !key || !cfg?.labels || entry !== last) return null;
						const suggested = await classify(key, excerpt, cfg);
						if ((await smartAccess(from, root)).person !== person) return null;
						return store.applySmart({ person, session, entry, json, suggested }, root);
					}, ctx),
				title: ({ entry, seed, title }, ctx) =>
					runtime.value.host.root(async (root) => {
						const { store, person, session } = await smartAccess(from, root);
						const state = await store.smartState({ person, session }, root);
						if (titleGrant?.entry !== entry || titleGrant.seed !== seed || titleGrant.json !== state.json)
							return null;
						titleGrant = undefined;
						if (state.last !== entry || !validSmart(state.json)?.titles || !title.trim()) return null;
						const rename = await titleTarget(from, seed, root);
						if (rename) await rename.setName({ name: title }, root);
						return null;
					}, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "worker" ? allow({ from: principal.session }) : deny("ascend: worker only")),
		},
	);
	host.serve(
		AgentTriage,
		(_params, _principal, { from }, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				list: (args, ctx) => runtime.value.host.root((root) => list(from, args, root), ctx),
				groups: (args, ctx) => runtime.value.host.root((root) => groups(from, args, root), ctx),
				change: (args, ctx) => runtime.value.host.root((root) => change(from, args, root), ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "worker" ? allow({ from: principal.session }) : deny("ascend: worker only")),
		},
	);
}
