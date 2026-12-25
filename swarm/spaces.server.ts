import {
	allow,
	bool,
	type Ctx,
	constant,
	deny,
	eq,
	type FacetHost,
	forbidden,
	invalid,
	json,
	method,
	obj,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	sessionOf,
	str,
	type ThingId,
	uuidv7,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type AcpProviderId, AcpProviderKind, AcpSessionKind } from "../acp/contract.ts";
import { piModelChoice, readChild, sendChild, stopChild } from "../acp/delegate.server.ts";
import { swarmPlugin } from "./plugin.ts";
import { active, choose, effort, occupying, validatePolicy } from "./policy.ts";
import { child, Round } from "./round.server.ts";
import { Board, Dispatch, LIMIT, Policy, type Profile, Spaces, Thread } from "./spaces.ts";

// A user's directory is not a delegation grant. Every operation goes through their live principal.
const Data = swarmPlugin.table("board", {
	version: 1,
	columns: { person: PersonId, board: json(Board, { version: 1 }) },
	key: ["person"],
});
const Store = swarmPlugin.local("boards", {
	version: 1,
	params: {},
	members: {
		boards: queries(Board, { mine: obj({ person: PersonId }) }),
		read: method(obj({ person: PersonId }), Board),
		create: method(obj({ person: PersonId, policy: Policy }), Thread),
		reserve: method(obj({ person: PersonId, request: Dispatch }), obj({ thread: Thread, policy: Policy })),
		update: method(obj({ person: PersonId, thread: Thread })),
		archive: method(obj({ person: PersonId, space: str(), thread: str(), archived: bool() })),
	},
});
function fail(reason: string): never {
	throw invalid("args", reason);
}
function row(p: Profile, title: string, complex: boolean): Thread {
	const level = effort(p, complex) ?? fail("No permitted effort.");
	return {
		key: uuidv7(),
		alias: p.alias,
		title: title.trim(),
		role: p.role,
		level,
		kind: p.provider.startsWith("acp:") ? "acp" : "pi",
		at: Date.now(),
		phase: "starting",
		archived: false,
		target: "",
		workspace: "",
	};
}
async function make(ctx: Ctx<PiRoamPrincipal>, policy: Policy, t: Thread): Promise<Thread> {
	const p = policy.profiles.find((x) => x.alias === t.alias) ?? fail("No profile.");
	const workspace = policy.workspace;
	const ws = await ctx.get(Workspace, { workspace });
	try {
		if (t.kind === "pi") {
			const model = await piModelChoice(ctx, workspace, { ...p, thinking: t.level });
			if (!ws.makeWorkspace) throw forbidden("Cannot create private threads.");
			const made = await ws.makeWorkspace(
				{ kind: SessionWorkspace.name, name: t.title, input: { shared: false, location: null, model } },
				ctx,
			);
			const target = sessionOf(made.workspace);
			return { ...t, target, workspace: target };
		}
		const providerId = p.provider.slice(4) as AcpProviderId;
		const ref = await ctx.get(AcpProviderKind.contract, { workspace, thing: providerId });
		try {
			const info = ref.info?.value;
			const model = info?.models.find((m) => m.id === p.model);
			const levels =
				model?.thoughtLevels ??
				info?.configOptions
					.find((c) => c.category === "thought_level" || c.id === "thinking")
					?.choices.map((c) => c.value);
			if (!model || !levels?.includes(t.level)) fail("ACP model or effort no longer offered.");
		} finally {
			ref.release();
		}
		if (!ws.makeThing) throw forbidden("Cannot create ACP sessions.");
		const made = await ws.makeThing(
			{
				kind: AcpSessionKind.name,
				name: t.title,
				input: { providerId, folder: policy.folder.trim(), model: p.model, thoughtLevel: t.level },
			},
			ctx,
		);
		return { ...t, target: made.thing, workspace };
	} finally {
		ws.release();
	}
}
export function serveSpaces(host: FacetHost<PiRoamPrincipal>) {
	const rounds = new Map<string, Round>();
	const pending = new Set<string>();
	host.serve(Store, (_, self) => {
		const table = self.table(Data);
		return {
			boards: self.queries(
				table,
				{ reads: ["board"], map: ({ board }) => board },
				{ mine: ({ person }: { person: PersonId }) => query(Data).where((r) => eq(r.person, person)) },
			),
			read: ({ person }, ctx) =>
				self.tx(async (tx) => (await tx.get(table, { person }))?.board ?? { spaces: [] }, ctx),
			create: ({ person, policy }, ctx) =>
				self.tx(async (tx) => {
					try {
						validatePolicy(policy);
					} catch (e) {
						fail(String(e));
					}
					const before = (await tx.get(table, { person }))?.board.spaces ?? [];
					const lead = row(policy.profiles.find((p) => p.role === "lead")!, policy.name, false);
					tx.put(table, {
						person,
						board: { spaces: [{ key: lead.key, policy, archived: false, threads: [lead] }, ...before] },
					});
					return lead;
				}, ctx),
			reserve: ({ person, request }, ctx) =>
				self.tx(async (tx) => {
					const board = (await tx.get(table, { person }))?.board ?? fail("Unknown board.");
					const space = board.spaces.find((s) => s.key === request.space) ?? fail("Unknown space.");
					if (!request.title.trim() || !request.text.trim()) fail("Name and message required.");
					let profile: Profile;
					try {
						profile = choose(board, space, request.role, request.alias);
					} catch (e) {
						return fail(String(e));
					}
					const thread = row(profile, request.title, request.complex);
					tx.put(table, {
						person,
						board: {
							spaces: board.spaces.map((s) =>
								s.key === space.key ? { ...s, threads: [thread, ...s.threads] } : s,
							),
						},
					});
					return { thread, policy: space.policy };
				}, ctx),
			update: ({ person, thread }, ctx) =>
				self.tx(async (tx) => {
					const board = (await tx.get(table, { person }))?.board ?? fail("Unknown board.");
					tx.put(table, {
						person,
						board: {
							spaces: board.spaces.map((s) => ({
								...s,
								threads: s.threads.map((t) => (t.key === thread.key ? { ...thread, archived: t.archived } : t)),
							})),
						},
					});
					return null;
				}, ctx),
			archive: ({ person, space, thread, archived }, ctx) =>
				self.tx(async (tx) => {
					const board = (await tx.get(table, { person }))?.board ?? fail("Unknown board.");
					const target = board.spaces.find((s) => s.key === space) ?? fail("Unknown space.");
					if (thread && !target.threads.some((t) => t.key === thread && t.role !== "lead"))
						fail("Unknown worker.");
					if (
						archived &&
						target.threads.some((t) => (!thread || t.key === thread) && (occupying(t) || t.phase === "starting"))
					)
						fail("Check running threads before archiving.");
					tx.put(table, {
						person,
						board: {
							spaces: board.spaces.map((s) =>
								s.key !== space
									? s
									: thread
										? { ...s, threads: s.threads.map((t) => (t.key === thread ? { ...t, archived } : t)) }
										: { ...s, archived },
							),
						},
					});
					return null;
				}, ctx),
		};
	});
	host.serve(
		Spaces,
		(_, __, { person }, self) => {
			const store = self.get(Store, {});
			const rows = self.liveQuery(store.boards.mine, { person }, { first: 1 });
			async function start(
				ctx: Ctx<PiRoamPrincipal>,
				policy: Policy,
				t: Thread,
				message?: string,
				round?: Round,
				track?: (t: Thread) => void,
			) {
				pending.add(t.key);
				let thread = t;
				try {
					round?.check();
					thread = await make(ctx, policy, t);
					await store.update({ person, thread }, ctx);
					track?.(thread);
					round?.check();
					if (message) {
						if (thread.kind === "acp") {
							const sess = await ctx.get(AcpSessionKind.contract, {
								workspace: policy.workspace,
								thing: thread.target as ThingId,
							});
							try {
								if (!sess.resume || !sess.prompt) throw forbidden("Cannot start this ACP session.");
								const state = await sess.resume({}, ctx);
								if (
									state.model !== policy.profiles.find((p) => p.alias === t.alias)?.model ||
									state.thoughtLevel !== t.level ||
									state.transcript.length
								)
									fail("ACP route changed or already in use. No prompt sent.");
								round?.check();
								const reply = await sess.prompt({ text: message }, ctx);
								const last = reply.transcript.at(-1);
								if (
									reply.status !== "idle" ||
									last?.role !== "assistant" ||
									last.status !== "done" ||
									!last.text.trim()
								)
									fail("Inspect the ACP turn before resending.");
							} finally {
								sess.release();
							}
						} else await sendChild(ctx, child(thread), message);
					}
					await store.update(
						{ person, thread: { ...thread, phase: message && t.kind === "pi" ? "active" : "idle" } },
						ctx,
					);
					return { ...thread, phase: message && t.kind === "pi" ? ("active" as const) : ("idle" as const) };
				} catch (error) {
					await store.update(
						{ person, thread: { ...thread, phase: thread.target ? "uncertain" : "failed" } },
						ctx,
					);
					throw error;
				} finally {
					pending.delete(t.key);
				}
			}
			return {
				board: self.derive([rows], ([now]) => now.rows[0] ?? { spaces: [] }),
				create: async (policy, ctx) => ({
					key: (await start(ctx, policy, await store.create({ person, policy }, ctx))).key,
				}),
				dispatch: async (request, ctx) => {
					const { policy, thread } = await store.reserve({ person, request }, ctx);
					return { key: (await start(ctx, policy, thread, request.text)).key };
				},
				round: async ({ space, objective, max }, ctx) => {
					const board = await store.read({ person }, ctx);
					const s = board.spaces.find((s) => s.key === space) ?? fail("Unknown space.");
					const available = Math.min(
						max,
						LIMIT - active(board).length,
						s.policy.limit - s.threads.filter(occupying).length,
					);
					if (available <= 0) fail("All slots occupied. Refresh slots before starting a round.");
					if (rounds.has(space)) fail("Round already running.");
					const run = new Round();
					rounds.set(space, run);
					try {
						await run.run(
							ctx,
							s,
							objective,
							available,
							async (title, role, complex, text, track) => {
								const { policy, thread } = await store.reserve(
									{ person, request: { space, title, role, complex, text, alias: "" } },
									ctx,
								);
								return start(ctx, policy, thread, text, run, track);
							},
							async (t) => {
								await store.update({ person, thread: { ...t, phase: "idle" } }, ctx);
							},
						);
						return null;
					} finally {
						rounds.delete(space);
					}
				},
				cancelRound: async ({ space }, ctx) => {
					if (!(await store.read({ person }, ctx)).spaces.some((s) => s.key === space)) fail("Unknown space.");
					const r = rounds.get(space);
					if (!r) fail("No active round.");
					await r.stop(ctx);
					return null;
				},
				refresh: async (_, ctx) => {
					const board = await store.read({ person }, ctx);
					for (const t of board.spaces
						.flatMap((s) => s.threads)
						.filter(
							(t) =>
								occupying(t) && !pending.has(t.key) && (t.phase !== "starting" || Date.now() - t.at > 60000),
						)) {
						if (!t.target) {
							await store.update({ person, thread: { ...t, phase: "failed" } }, ctx);
							continue;
						}
						const { status } = await readChild(ctx, child(t));
						if (["idle", "stopped", "failed", "error"].includes(status))
							await store.update(
								{ person, thread: { ...t, phase: status === "idle" ? "idle" : "failed" } },
								ctx,
							);
					}
					return null;
				},
				stop: async ({ space, thread }, ctx) => {
					const t = (await store.read({ person }, ctx)).spaces
						.find((s) => s.key === space)
						?.threads.find((t) => t.key === thread);
					if (!t?.target || t.role === "lead") fail("Unknown worker.");
					await stopChild(ctx, child(t));
					return null;
				},
				archive: (args, ctx) => {
					if (rounds.has(args.space)) fail("Stop the active round first.");
					return store.archive({ person, ...args }, ctx);
				},
			};
		},
		{
			admit: (_, p) =>
				constant(
					p.kind === "person"
						? allow({ person: p.person })
						: deny("Only signed-in people can access Swarm spaces."),
				),
		},
	);
}
