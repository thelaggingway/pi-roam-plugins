import {
	allow,
	type Ctx,
	callerKeyOf,
	constant,
	defineFacet,
	deny,
	eq,
	forbidden,
	int,
	invalid,
	json,
	method,
	NO_THING,
	obj,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	type SessionId,
	ShareList,
	str,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, OneThing, OwnerAccess, thingServer, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	Agent,
	Anchor,
	Book,
	EmbeddingStatus,
	Embeddings,
	KnowledgeSettings,
	type Note,
	type Review,
} from "./contract.ts";
import { testEmbedding } from "./embedding.ts";
import { empty } from "./library.ts";
import { setupLite } from "./lite.ts";
import { knowledge } from "./plugin.ts";
import { Shared, serveShared } from "./shared.server.ts";
import { connector } from "./weknora.ts";

type Context = Ctx<PiRoamPrincipal>;
async function requireExclusiveOwnerAgent(session: string, ctx: Ctx<PiRoamPrincipal>): Promise<PersonId> {
	const sid = session as SessionId;
	const kindRef = await ctx.get(WorkspaceKindOf, { workspace: sid });
	try {
		if (kindRef.kind.value !== SessionWorkspace.name) {
			throw forbidden("Knowledge requires a private owner session.");
		}
	} finally {
		kindRef.release();
	}
	const shares = await ctx.get(ShareList, { workspace: sid, thing: NO_THING });
	try {
		const watch = await shares.list.watch(ctx);
		try {
			const others = watch.value.rows.filter(({ party }) => party.kind !== "agent" || party.session !== sid);
			const sole = others[0];
			if (
				others.length === 1 &&
				sole?.rowHere &&
				sole.party.kind === "person" &&
				sole.by.kind === "system" &&
				(sole.by.as === "maker" || (sole.owner && sole.by.as === "owner"))
			) {
				const access = await ctx.get(OwnerAccess, {
					callerKey: callerKeyOf({ kind: "person", person: sole.party.person }),
				});
				try {
					if (access.owner.value) return sole.party.person;
				} finally {
					access.release();
				}
			}
		} finally {
			await watch.stop();
		}
	} finally {
		shares.release();
	}
	throw forbidden("Knowledge requires a private owner session.");
}

const RecordData = obj({ book: Book, token: str(), generation: int() });
const Table = knowledge.table("library", {
	version: 1,
	columns: { owner: PersonId, data: json(RecordData, { version: 1 }) },
	key: ["owner"],
});
export const Store = knowledge.local("library-store", {
	version: 1,
	params: {},
	members: {
		books: queries(Book, { all: obj({ owner: PersonId }) }),
		read: method(obj({ owner: PersonId }), RecordData),
		put: method(obj({ owner: PersonId, data: RecordData })),
	},
});
function settings(b: Book) {
	return {
		enabled: b.enabled,
		assisted: b.assisted,
		port: b.port,
		base: b.base,
		remaining: b.pages.length + b.drafts.length,
	};
}
function fail(message: string): never {
	throw invalid("args", message);
}
const activating = new Set<PersonId>();
const Binding = obj({ revision: int(), token: str() });
const Keys = knowledge.table("embedding-keys", {
	version: 1,
	columns: { owner: PersonId, revision: int(), token: str() },
	key: ["owner"],
});
const ProviderStore = knowledge.local("embedding-store", {
	version: 1,
	params: {},
	members: {
		statuses: queries(EmbeddingStatus, { all: obj({ owner: PersonId }) }),
		read: method(obj({ owner: PersonId }), Binding),
		write: method(obj({ owner: PersonId, revision: int(), token: str() })),
	},
});
export default defineFacet((host) => {
	serveShared(host, async (owner, ctx) => {
		const store = await ctx.get(Store, {});
		const { book, token } = await store.read({ owner }, ctx);
		if (!token || !book.base) return;
		const anchor = await ctx.get(OneThing, { kind: Anchor.name });
		const thing = anchor.thing.value;
		if (!thing) return;
		const vault = await ctx.get(Secrets, {});
		return withSecret(
			vault,
			{ thing, token },
			(bytes) => ({
				binding: `${book.port}/${book.base}`,
				api: connector(book.port, book.base, new TextDecoder().decode(bytes)),
			}),
			ctx,
		);
	});
	host.serve(ProviderStore, (_, self) => {
		const table = self.table(Keys);
		return {
			statuses: self.queries(
				table,
				{ reads: ["revision", "token"], map: ({ revision, token }) => ({ revision, configured: !!token }) },
				{ all: ({ owner }: { owner: PersonId }) => query(Keys).where((r) => eq(r.owner, owner)) },
			),
			read: ({ owner }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(table, { owner });
					return { revision: row?.revision ?? 0, token: row?.token ?? "" };
				}, ctx),
			write: ({ owner, revision, token }, ctx) =>
				self.tx(async (tx) => {
					if (((await tx.get(table, { owner }))?.revision ?? 0) !== revision)
						fail("Embedding key changed. Refresh first.");
					tx.put(table, { owner, revision: revision + 1, token });
					return null;
				}, ctx),
		};
	});
	host.serve(
		Embeddings,
		(_, principal, __, self) => {
			if (principal.kind !== "person") throw forbidden("Owner only.");
			const owner = principal.person;
			const store = self.get(ProviderStore, {});
			const rows = self.liveQuery(store.statuses.all, { owner }, { first: 1 });
			const anchor = self.get(OneThing, { kind: Anchor.name });
			async function binding(revision: number, ctx: Context) {
				const current = await store.read({ owner }, ctx);
				if (current.revision !== revision) fail("Embedding key changed. Refresh first.");
				return { thing: anchor.thing.value || fail("Knowledge vault not ready."), token: current.token };
			}
			async function replace(revision: number, key: string, ctx: Context) {
				if (activating.has(owner)) fail("Setup is in progress.");
				const previous = await binding(revision, ctx);
				const vault = await ctx.get(Secrets, {});
				const bytes = new TextEncoder().encode(key);
				let token = "";
				try {
					if (key) token = await vault.put({ thing: previous.thing, value: bytes }, ctx);
				} finally {
					bytes.fill(0);
				}
				try {
					await store.write({ owner, revision, token }, ctx);
				} catch (error) {
					if (token) await vault.remove({ thing: previous.thing, token }, ctx);
					throw error;
				}
				if (previous.token) await vault.remove(previous, ctx);
				return null;
			}
			return {
				status: self.derive([rows], ([r]) => r.rows[0] ?? { revision: 0, configured: false }),
				save: ({ revision, key }, ctx) => {
					if (!/^[!-~]+$/.test(key)) fail("Enter the virtual key without spaces.");
					return replace(revision, key, ctx);
				},
				remove: ({ revision }, ctx) => replace(revision, "", ctx),
				activateLite: async ({ revision }, ctx) => {
					const saved = await binding(revision, ctx);
					if (!saved.token) fail("Save a Bifrost key first.");
					const library = await ctx.get(Store, {});
					const current = await library.read({ owner }, ctx);
					if (current.token || activating.has(owner)) fail("Already connected or connecting.");
					activating.add(owner);
					try {
						const vault = await ctx.get(Secrets, {});
						const result = await withSecret(vault, saved, (bytes) => setupLite(bytes), ctx).catch(() =>
							fail(
								"Lite verification failed. Check the local service and Bifrost route. The model credential may already be saved.",
							),
						);
						await binding(revision, ctx);
						const data = await library.read({ owner }, ctx);
						if (data.token) fail("Another connector was saved during setup.");
						const bytes = new TextEncoder().encode(result.key);
						try {
							const token = await vault.put({ thing: saved.thing, value: bytes }, ctx);
							try {
								await library.put(
									{ owner, data: { ...data, token, book: { ...data.book, base: result.base, port: 18549 } } },
									ctx,
								);
							} catch (error) {
								await vault.remove({ thing: saved.thing, token }, ctx);
								throw error;
							}
						} finally {
							bytes.fill(0);
						}
						return null;
					} finally {
						activating.delete(owner);
					}
				},
				test: async ({ revision }, ctx) => {
					const saved = await binding(revision, ctx);
					if (!saved.token) fail("Save a Bifrost key first.");
					const vault = await ctx.get(Secrets, {});
					try {
						await withSecret(vault, saved, (bytes) => testEmbedding(new TextDecoder().decode(bytes)), ctx);
					} catch {
						fail("Embedding test failed. Check the Bifrost key, route, model access and vector size.");
					}
					await binding(revision, ctx);
					return null;
				},
			};
		},
		{ admit: admitOwner },
	);
	thingServer(host, Anchor, { implement: () => ({}) });
	host.serve(Store, (_, self) => {
		const table = self.table(Table);
		return {
			books: self.queries(
				table,
				{ reads: ["data"], map: ({ data }) => data.book },
				{ all: ({ owner }: { owner: PersonId }) => query(Table).where((r) => eq(r.owner, owner)) },
			),
			read: ({ owner }, ctx) =>
				self.tx(
					async (tx) => (await tx.get(table, { owner }))?.data ?? { generation: 0, token: "", book: empty() },
					ctx,
				),
			put: ({ owner, data }, ctx) =>
				self.tx(async (tx) => {
					if (((await tx.get(table, { owner }))?.data.generation ?? 0) !== data.generation)
						fail("Knowledge changed. Refresh and try again.");
					if (Buffer.byteLength(JSON.stringify(data.book)) > 750000)
						fail("Knowledge settings exceed the storage limit.");
					tx.put(table, { owner, data: { ...data, generation: data.generation + 1 } });
					return null;
				}, ctx),
		};
	});
	host.serve(
		Agent,
		(_, principal) => {
			async function authorized(ctx: Context) {
				if (principal.kind !== "worker") throw forbidden("Worker required.");
				const owner = await requireExclusiveOwnerAgent(principal.session, ctx);
				const store = await ctx.get(Store, {});
				const data = await store.read({ owner }, ctx);
				if (!data.book.enabled) throw forbidden("Enable session access in Knowledge.");
				return { owner, store, data, session: principal.session };
			}
			return {
				assisted: async (_, ctx) => {
					try {
						return (await authorized(ctx)).data.book.assisted;
					} catch {
						return false;
					}
				},
				capture: async (input, ctx) => {
					const { owner } = await authorized(ctx);
					return (await ctx.get(Shared, {})).capture({ owner, input, manual: false }, ctx);
				},
				recall: async (input, ctx) => {
					const { owner } = await authorized(ctx);
					return (await ctx.get(Shared, {})).recall({ owner, input }, ctx);
				},
			};
		},
		{ admit: (_, p) => constant(p.kind === "worker" ? allow({}) : deny("Only session workers.")) },
	);
	host.serve(
		KnowledgeSettings,
		(_, principal, __, self) => {
			if (principal.kind !== "person") throw forbidden("Owner only.");
			const owner = principal.person;
			const store = self.get(Store, {});
			const rows = self.liveQuery(store.books.all, { owner }, { first: 1 });
			const anchor = self.get(OneThing, { kind: Anchor.name });
			function thing() {
				return anchor.thing.value || fail("Knowledge vault not ready.");
			}
			const change = async (ctx: Context, edit: (b: Book) => void) => {
				const data = await store.read({ owner }, ctx);
				const book = structuredClone(data.book);
				try {
					edit(book);
				} catch (e) {
					fail(e instanceof Error ? e.message : "Review the settings.");
				}
				await store.put({ owner, data: { ...data, book } }, ctx);
				return null;
			};
			async function review(ctx: Context) {
				if (
					principal.kind !== "person" ||
					!principal.signIn ||
					ctx.principal?.kind !== "person" ||
					ctx.principal.signIn !== principal.signIn
				)
					throw forbidden("Sign in as the owner to retire old entries.");
				const data = await store.read({ owner }, ctx);
				const items: Review["items"] = [];
				const notes: Note[] = [];
				for (const n of [...data.book.pages, ...data.book.drafts]) {
					const draft = !("history" in n);
					const { id, domain, title, body, source, project } = n;
					const item: Review["items"][number] = {
						id,
						domain,
						title,
						body,
						source,
						project,
						draft,
						versions: draft ? 0 : n.history.length,
						linked: !draft && !!(n.remote || n.pending),
						match: "blocked",
					};
					items.push(item);
					if (domain !== "Personal" && !draft && !n.pending && !n.remote) {
						notes.push({ domain, title, body, project, source });
						item.match = "missing";
					}
				}
				const shared = await ctx.get(Shared, {});
				const matches = await shared.compare({ owner, notes }, ctx);
				let index = 0;
				for (const item of items) if (item.match !== "blocked") item.match = matches[index++] ?? "blocked";
				return { data, items, shared };
			}
			async function reviewed(ctx: Context, input: { id: string; generation: number; draft: boolean }) {
				const { data, items, shared } = await review(ctx);
				const item = items.find((x) => x.id === input.id && x.draft === input.draft);
				if (data.generation !== input.generation || !item) return fail("Review the current entries again.");
				return { data, item, shared };
			}
			return {
				book: self.derive([rows], ([r]) => settings(r.rows[0] ?? empty())),
				reviewLegacy: async (_, ctx) => {
					const { data, items } = await review(ctx);
					return { generation: data.generation, items };
				},
				importLegacy: async (input, ctx) => {
					const { item, shared } = await reviewed(ctx, input);
					const { domain, body, title, project } = item;
					if (!input.verified || item.match !== "missing" || domain === "Personal" || item.draft)
						return fail("Only unmatched approved entries with a verified report may be imported.");
					return shared.capture(
						{
							owner,
							manual: true,
							input: { domain, project, title, body, source: input.source, expectedVersion: 0 },
						},
						ctx,
					);
				},
				retireLegacy: async (input, ctx) => {
					const { item, data } = await reviewed(ctx, input);
					if (
						input.title !== item.title ||
						(!input.discard && (!["current", "history"].includes(item.match) || item.versions > 0))
					)
						return fail("Confirm removal of this exact entry and its previous versions.");
					const book = structuredClone(data.book);
					if (item.draft) book.drafts = book.drafts.filter((x) => x.id !== item.id);
					else book.pages = book.pages.filter((x) => x.id !== item.id);
					await store.put({ owner, data: { ...data, book } }, ctx);
					return null;
				},
				enable: ({ enabled, assisted }, ctx) =>
					change(ctx, (b) => {
						b.enabled = enabled;
						b.assisted = enabled && assisted === true;
					}),
				connect: async ({ port, base, key }, ctx) => {
					connector(port, base, key);
					const data = await store.read({ owner }, ctx);
					if (data.token || activating.has(owner)) fail("Disconnect first or wait for setup.");
					const vault = await ctx.get(Secrets, {});
					const bytes = new TextEncoder().encode(key);
					try {
						const token = await vault.put({ thing: thing(), value: bytes }, ctx);
						await store.put({ owner, data: { ...data, token, book: { ...data.book, port, base } } }, ctx);
					} finally {
						bytes.fill(0);
					}
					return null;
				},
				disconnect: async (_, ctx) => {
					const data = await store.read({ owner }, ctx);
					if (!data.token) return null;
					const book = structuredClone(data.book);
					book.port = 0;
					book.base = "";
					await store.put({ owner, data: { ...data, token: "", book } }, ctx);
					const vault = await ctx.get(Secrets, {});
					await vault.remove({ thing: thing(), token: data.token }, ctx);
					return null;
				},
			};
		},
		{ admit: admitOwner },
	);
});
