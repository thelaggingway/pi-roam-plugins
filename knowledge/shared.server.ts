import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
	arr,
	BACKGROUND_CONTEXT,
	bool,
	type Ctx,
	callerKeyOf,
	contribute,
	eq,
	type FacetHost,
	forbidden,
	int,
	invalid,
	type JsonValue,
	json,
	method,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, Http, type HttpRequest, type HttpResponse, OwnerAccess } from "@earendil-works/pi-roam/v1/server";
import { Capture, sharedDomains as domains, Hits, Match, Note, Query, Receipt } from "./contract.ts";
import { clean, identity } from "./library.ts";
import { knowledge } from "./plugin.ts";
import { Browse, Card, Decision, Mint, Results, SharedManager, Summary, Titles } from "./shared.ts";
import type { connector } from "./weknora.ts";

type Index = { binding: string; api: ReturnType<typeof connector> };
type GetIndex = (owner: PersonId, ctx: Ctx<PiRoamPrincipal>) => Promise<Index | undefined>;
const Credential = knowledge.table("shared-grants", {
	version: 1,
	columns: { id: str(), owner: PersonId, digest: str(), write: bool(), expires: int() },
	key: ["id"],
});
const Overview = knowledge.table("shared-status", {
	version: 1,
	columns: { owner: PersonId, status: json(Summary, { version: 1 }) },
	key: ["owner"],
});
const Stored = obj({
	card: Card,
	history: arr(Card),
	archived: bool(),
	pending: opt(int()),
	binding: opt(str()),
	remote: opt(str()),
});
type Stored = Static<typeof Stored>;
const Cards = knowledge.table("shared-cards", {
	version: 1,
	columns: { owner: PersonId, id: str(), data: json(Stored, { version: 1 }) },
	key: ["owner", "id"],
});
const empty = (): Summary => ({ keys: [], requests: [], count: 0, audit: [] });
const auth = { id: str(), digest: str() };
export const Shared = knowledge.local("shared-store", {
	version: 1,
	params: {},
	members: {
		compare: method(obj({ owner: PersonId, notes: arr(Note) }), arr(Match)),
		status: queries(Summary, { all: obj({ owner: PersonId }) }),
		mint: method(obj({ owner: PersonId, input: Mint }), obj({ token: str() })),
		revoke: method(obj({ owner: PersonId, id: str() })),
		decide: method(obj({ owner: PersonId, input: Decision })),
		browse: method(obj({ owner: PersonId, input: Browse }), Results),
		titles: method(obj({ owner: PersonId, query: str() }), Titles),
		capture: method(obj({ owner: PersonId, input: Capture, manual: bool() }), Receipt),
		recall: method(obj({ owner: PersonId, input: Query }), Hits),
		validate: method(obj(auth), bool()),
		run: method(obj({ ...auth, path: str(), method: str(), payload: str() }), obj({ status: int(), body: str() })),
	},
});
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const normalize = (s: string) => s.normalize("NFKC").trim().toLowerCase();
function audit(s: Summary, by: string, action: string, id: string) {
	s.audit = [{ by, action, id, at: Date.now() }, ...s.audit].slice(0, 100);
}
function requireInput(ok: unknown): asserts ok {
	if (!ok) throw Error("invalid");
}
function field(x: unknown, max: number) {
	requireInput(
		typeof x === "string" &&
			x.trim() &&
			x.length <= max &&
			!Array.from(x).some((c) => c.charCodeAt(0) < 32 && !"\n\t\r".includes(c)),
	);
	return x.trim();
}
function parseNote(p: Record<string, unknown>): Note {
	const domain = domains.find((d) => d === p.domain);
	requireInput(domain);
	const note = clean({
		domain,
		title: field(p.title, 120),
		project: field(p.project, 72),
		body: field(p.body, 6000),
		source: field(p.source, 400),
	});
	requireInput(
		!/(?:knw_[a-f0-9]{16}_|piroam_[a-f0-9]{12}_|sk-bf-|secret_[\w-]{20,}|ntn_[\w-]{20,})/i.test(JSON.stringify(note)),
	);
	return note;
}
function select(
	rows: Stored[],
	q: string,
	project: string,
	offset: number,
	limit: number,
	rank?: string[],
	binding?: string,
) {
	const words = normalize(q).split(/\s+/u).filter(Boolean);
	const hits = rows
		.flatMap(({ card, archived, remote, binding: scope }) => {
			if (archived || (project && normalize(card.project) !== normalize(project))) return [];
			const title = normalize(`${card.domain} ${card.project} ${card.title}`);
			const body = normalize(`${card.body} ${card.source}`);
			const pos = rank && remote && scope === binding && card.indexed ? rank.indexOf(remote) : -1;
			const score =
				(pos >= 0 ? 1000 - pos : 0) +
				words.reduce((n, w) => n + (title.includes(w) ? 4 : body.includes(w) ? 1 : 0), 0);
			return !words.length || score ? [{ card, score }] : [];
		})
		.sort((a, b) => b.score - a.score || b.card.at - a.card.at || a.card.id.localeCompare(b.card.id));
	return { total: hits.length, items: hits.slice(offset, offset + limit).map((x) => x.card) };
}
const result = (status: number, data: unknown) => ({ status, body: JSON.stringify(data) });
const error = (status: number, code: string) => result(status, { code });
const denied = () => error(401, "invalid_key");
const writeRoute = (method: string, path: string) => method === "PATCH" || (method === "POST" && path !== "search");
const maxCards = 5000;
export function serveShared(host: FacetHost<PiRoamPrincipal>, getIndex: GetIndex) {
	host.serve(Shared, (_, self) => {
		const keys = self.table(Credential),
			info = self.table(Overview),
			docs = self.table(Cards);
		async function authorize(id: string, digest: string, ctx: Ctx<PiRoamPrincipal>) {
			const key = await self.tx((tx) => tx.get(keys, { id }), ctx);
			if (
				!timingSafeEqual(Buffer.from(digest, "hex"), Buffer.from(key?.digest ?? "0".repeat(64), "hex")) ||
				!key ||
				key.expires <= Date.now()
			)
				return;
			const access = await ctx.get(OwnerAccess, { callerKey: callerKeyOf({ kind: "person", person: key.owner }) });
			try {
				if (access.owner.value) return key;
			} finally {
				access.release();
			}
		}
		const list = (owner: PersonId, ctx: Ctx<PiRoamPrincipal>) =>
			self.tx(async (tx) => {
				const all: Stored[] = [];
				for await (const row of tx.rows(
					docs,
					query(Cards).where((r) => eq(r.owner, owner)),
				))
					if (!row.data.archived) all.push(row.data);
				return all;
			}, ctx);
		async function saveShared(
			owner: PersonId,
			actor: { credential: string } | { native: "Pi thread" | "Owner" },
			p: Record<string, unknown>,
			method: string,
			path: string,
			match: RegExpExecArray | null,
			id: string,
			suffix: string | undefined,
			ctx: Ctx<PiRoamPrincipal>,
		) {
			const by = "credential" in actor ? actor.credential : actor.native;
			const create = method === "POST" && path === "documents";
			const request = method === "POST" && suffix === "deletion-requests";
			if (!create && !request && !(method === "PATCH" && match && !suffix)) return error(404, "not_found");
			let note: Note | undefined,
				reason = "";
			try {
				if (!create) requireInput(Number.isSafeInteger(p.version));
				if (request) reason = field(p.reason, 300);
				else note = parseNote(p);
			} catch {
				return error(400, "invalid_fields");
			}
			const idx = note ? await getIndex(owner, ctx).catch(() => undefined) : undefined;
			const outcome = await self.tx(async (tx) => {
				if ("credential" in actor) {
					const k = await tx.get(keys, { id: by });
					if (!k?.write || k.owner !== owner || k.expires <= Date.now()) return { reply: denied() };
				}
				const status = structuredClone((await tx.get(info, { owner }))?.status ?? empty());
				const prev = (await tx.get(docs, { owner, id }))?.data;
				if (!create && (!prev || prev.archived)) return { reply: error(404, "not_found") };
				if (prev && prev.card.version !== p.version) return { reply: error(409, "stale_revision") };
				if (prev?.pending) return { reply: error(409, "delivery_unconfirmed") };
				if (prev && request) {
					if (status.requests.some((x) => x.id === id) || status.requests.length >= 100)
						return { reply: error(409, "pending_review") };
					status.requests.push({
						id,
						version: prev.card.version,
						title: prev.card.title,
						at: Date.now(),
						reason,
						by,
					});
					audit(status, by, "request-archive", id);
					tx.put(info, { owner, status });
					return { reply: result(202, { id, status: "pending" }) };
				}
				if (!note) return { reply: error(400, "invalid_fields") };
				if (prev && identity(prev.card) !== identity(note)) return { reply: error(409, "identity_change") };
				if (
					prev &&
					"native" in actor &&
					(prev.card.source !== note.source ||
						prev.card.project !== note.project ||
						prev.card.title !== note.title)
				)
					return { reply: error(409, "source_or_identity_changed") };
				if (prev && "native" in actor && prev.card.body === note.body) return { reply: result(200, prev.card) };
				if (create) {
					if (status.count >= maxCards) return { reply: error(409, "capacity") };
					for await (const row of tx.rows(
						docs,
						query(Cards).where((r) => eq(r.owner, owner)),
					))
						if (
							!row.data.archived &&
							(identity(row.data.card) === identity(note) ||
								("native" in actor && row.data.card.source === note.source))
						)
							return { reply: error(409, "duplicate") };
					status.count++;
				}
				const card = { ...note, id, version: (prev?.card.version ?? 0) + 1, at: Date.now(), by, indexed: false };
				const doc: Stored = {
					card,
					archived: false,
					history: prev ? [prev.card, ...prev.history].slice(0, 5) : [],
					...(prev?.remote ? { remote: prev.remote, binding: prev.binding } : {}),
					...(idx ? { binding: idx.binding, pending: card.at } : {}),
				};
				if (prev?.remote && (!idx || prev.binding !== idx.binding)) return { reply: error(409, "index_changed") };
				status.requests = status.requests.filter((r) => r.id !== id);
				audit(status, by, create ? "create" : "update", id);
				tx.put(docs, { owner, id, data: doc });
				tx.put(info, { owner, status });
				return { doc };
			}, ctx);
			if (outcome.reply) return outcome.reply;
			const doc = outcome.doc;
			if (idx) {
				try {
					const remote = await idx.api.publish({ ...doc.card, remote: doc.remote });
					const indexed = await idx.api.completed(remote).catch(() => false);
					await self.tx(async (tx) => {
						const current = await tx.get(docs, { owner, id });
						if (!current || current.data.card.version !== doc.card.version || current.data.archived)
							throw Error("changed");
						const next = { ...current.data, remote, card: { ...doc.card, indexed } };
						delete next.pending;
						tx.put(docs, { owner, id, data: next });
					}, ctx);
					return result(create ? 201 : 200, {
						...doc.card,
						indexed,
						delivery: indexed ? "indexed" : "accepted",
					});
				} catch {
					// Clear pending flag so a transient WeKnora error does not permanently wedge future updates to this card.
					await self
						.tx(async (tx) => {
							const current = await tx.get(docs, { owner, id });
							if (!current || current.data.card.version !== doc.card.version || current.data.archived) return;
							const next = { ...current.data };
							delete next.pending;
							tx.put(docs, { owner, id, data: next });
						}, BACKGROUND_CONTEXT)
						.catch(() => {});
					return result(202, { ...doc.card, delivery: "unconfirmed" });
				}
			}
			return result(create ? 201 : 200, { ...doc.card, delivery: "local" });
		}
		return {
			compare: async ({ owner, notes }, ctx) => {
				const rows = await list(owner, ctx);
				return notes.map((n) => {
					const matches = rows.filter((r) => identity(r.card) === identity(n) || r.card.source === n.source);
					if (!matches.length) {
						// A renamed card or a different Notion URL is not a reason to publish the same text twice.
						if (rows.some((r) => r.card.body === n.body || r.history.some((h) => h.body === n.body)))
							return "conflict" as const;
						return "missing" as const;
					}
					const row = matches[0]!;
					if (matches.length !== 1 || identity(row.card) !== identity(n) || row.pending)
						return "conflict" as const;
					if (row.card.body === n.body) return "current" as const;
					return row.history.some((h) => identity(h) === identity(n) && h.body === n.body)
						? ("history" as const)
						: ("conflict" as const);
				});
			},
			recall: async ({ owner, input }, ctx) => ({
				pages: select(await list(owner, ctx), input.query, input.project ?? "", 0, 5).items.map(
					({ id, domain, project, title, body, source, at, version }) => ({
						id,
						domain,
						project,
						title,
						body,
						source,
						at,
						version,
						session: "",
					}),
				),
			}),
			capture: async ({ owner, input, manual }, ctx) => {
				const { documentId, expectedVersion, ...note } = input;
				if (
					note.body.length > 900 ||
					!/^https:\/\/app\.notion\.com\/p\/[a-f0-9]{32}$/.test(note.source) ||
					(expectedVersion === 0 ? documentId !== undefined : !documentId || !/^[a-f0-9-]{36}$/.test(documentId))
				)
					throw invalid(
						"args",
						"Use a verified Notion report, a concise summary and the current ID/version for edits.",
					);
				const path = documentId ? `documents/${documentId}` : "documents";
				const r = await saveShared(
					owner,
					{ native: manual ? "Owner" : "Pi thread" },
					{ ...note, version: expectedVersion },
					documentId ? "PATCH" : "POST",
					path,
					/^documents\/([0-9a-f-]{36})$/.exec(path),
					documentId ?? uuidv7(),
					undefined,
					ctx,
				);
				const v = JSON.parse(r.body);
				if (r.status >= 400)
					throw invalid("args", `Shared capture failed: ${v.code}. Recall the shared record before retrying.`);
				return { id: v.id, version: v.version, indexed: v.indexed };
			},
			status: self.queries(
				info,
				{ reads: ["status"], map: ({ status }) => status },
				{ all: ({ owner }: { owner: PersonId }) => query(Overview).where((r) => eq(r.owner, owner)) },
			),
			mint: ({ owner, input }, ctx) =>
				self.tx(async (tx) => {
					const status = structuredClone((await tx.get(info, { owner }))?.status ?? empty());
					const name = input.name.trim();
					if (!name || /[\r\n]/.test(name) || status.keys.length >= 32)
						throw invalid("args", "Use a label and keep at most 32 keys.");
					const id = randomBytes(8).toString("hex"),
						token = `knw_${id}_${randomBytes(32).toString("base64url")}`;
					const created = Date.now(),
						expires = created + input.days * 86400000;
					tx.put(keys, { owner, id, digest: hash(token), expires, write: input.write });
					status.keys.push({ id, name, write: input.write, created, expires });
					audit(status, "owner", "mint", id);
					tx.put(info, { owner, status });
					return { token };
				}, ctx),
			revoke: ({ owner, id }, ctx) =>
				self.tx(async (tx) => {
					const status = structuredClone((await tx.get(info, { owner }))?.status ?? empty());
					if ((await tx.get(keys, { id }))?.owner !== owner) throw invalid("args", "Unknown grant.");
					tx.delete(keys, { id });
					status.keys = status.keys.filter((k) => k.id !== id);
					audit(status, "owner", "revoke", id);
					tx.put(info, { owner, status });
					return null;
				}, ctx),
			titles: async ({ owner, query }, ctx) => {
				const words = normalize(query).split(/\s+/u);
				return (await list(owner, ctx))
					.map(({ card }) => card)
					.filter((c) => words.every((w) => normalize(`${c.title} ${c.domain} ${c.project}`).includes(w)))
					.sort((a, b) => b.at - a.at)
					.slice(0, 30)
					.map(({ id, domain, project, title, version }) => ({ id, domain, project, title, version }));
			},
			browse: async ({ owner, input }, ctx) => select(await list(owner, ctx), input.query, "", input.offset, 20),
			decide: ({ owner, input: { id, version, approve } }, ctx) =>
				self.tx(async (tx) => {
					const status = structuredClone((await tx.get(info, { owner }))?.status ?? empty());
					const row = await tx.get(docs, { owner, id });
					if (
						!row ||
						row.data.archived ||
						row.data.card.version !== version ||
						!status.requests.some((r) => r.id === id && r.version === version)
					)
						throw invalid("args", "Request changed. Refresh.");
					if (approve) {
						tx.put(docs, { owner, id, data: { ...row.data, archived: true } });
						status.count--;
					}
					status.requests = status.requests.filter((r) => r.id !== id);
					audit(status, "owner", approve ? "archive" : "decline", id);
					tx.put(info, { owner, status });
					return null;
				}, ctx),
			validate: async ({ id, digest }, ctx) => !!(await authorize(id, digest, ctx)),
			run: async ({ id: by, digest, method, path, payload }, ctx) => {
				const grant = await authorize(by, digest, ctx);
				if (!grant) return denied();
				const { owner, write } = grant;
				if (writeRoute(method, path) && !write) return error(403, "read_only");
				if (method === "GET" && path === "capabilities")
					return result(200, {
						version: "v1",
						collection: "shared",
						read: true,
						write,
						requestDeletion: write,
						delete: false,
						expires: grant.expires,
					});
				if (method === "GET" && path === "collections")
					return result(200, [
						{
							id: "shared",
							domains: [...domains],
							count: await self.tx(async (tx) => (await tx.get(info, { owner }))?.status.count ?? 0, ctx),
						},
					]);
				const p: Record<string, unknown> = JSON.parse(payload);
				if ((method === "GET" && path === "documents") || (method === "POST" && path === "search")) {
					const search = path === "search";
					let q = "",
						project = "";
					const offset = Number(p.offset ?? 0),
						limit = Number(p.limit ?? (search ? 5 : 20));
					try {
						if (search) q = field(p.query, 220);
						if (p.project !== undefined) project = field(p.project, 72);
						requireInput(
							Number.isSafeInteger(offset) &&
								offset >= 0 &&
								Number.isInteger(limit) &&
								limit >= 1 &&
								limit <= 50 &&
								(p.semantic === undefined || typeof p.semantic === "boolean"),
						);
					} catch {
						return error(400, "invalid_query");
					}
					let rank: string[] | undefined, binding: string | undefined;
					if (search && p.semantic === true) {
						try {
							const idx = await getIndex(owner, ctx);
							if (idx) {
								rank = await idx.api.search(q);
								binding = idx.binding;
							}
						} catch {
							/* local fallback */
						}
					}
					return result(200, {
						...select(await list(owner, ctx), q, project, offset, limit, rank, binding),
						mode: rank ? "hybrid" : "local",
					});
				}
				const match = /^documents\/([0-9a-f-]{36})(?:\/(history|deletion-requests))?$/.exec(path);
				const id = match?.[1] ?? uuidv7();
				const suffix = match?.[2];
				if (method === "GET" && match && suffix !== "deletion-requests") {
					const data = await self.tx(async (tx) => (await tx.get(docs, { owner, id }))?.data, ctx);
					if (!data || data.archived) return error(404, "not_found");
					if (suffix) return result(200, data.history);
					// A receipt can precede the final parse by seconds or minutes. Recheck the
					// existing remote ID only; never publish from a read or infer a lost receipt.
					if (!data.card.indexed && data.remote && data.binding && !data.pending) {
						const idx = await getIndex(owner, ctx).catch(() => undefined);
						if (
							idx &&
							idx.binding === data.binding &&
							(await idx.api.completed(data.remote, 1).catch(() => false))
						) {
							return self.tx(async (tx) => {
								const current = (await tx.get(docs, { owner, id }))?.data;
								if (!current || current.archived) return error(404, "not_found");
								if (
									current.pending ||
									current.card.version !== data.card.version ||
									current.binding !== data.binding ||
									current.remote !== data.remote
								)
									return result(200, current.card);
								const card = { ...current.card, indexed: true };
								tx.put(docs, { owner, id, data: { ...current, card } });
								return result(200, card);
							}, ctx);
						}
					}
					return result(200, data.card);
				}
				return saveShared(owner, { credential: by }, p, method, path, match, id, suffix, ctx);
			},
		};
	});
	host.serve(
		SharedManager,
		(_, principal, __, self) => {
			if (principal.kind !== "person" || principal.signIn === undefined) throw forbidden("Owner sign-in required.");
			const owner = principal.person;
			const store = self.get(Shared, {});
			const rows = self.liveQuery(store.status.all, { owner }, { first: 1 });
			return {
				status: self.derive([rows], ([r]) => r.rows[0] ?? empty()),
				create: (note, ctx) => store.capture({ owner, input: { ...note, expectedVersion: 0 }, manual: true }, ctx),
				mint: (input, ctx) => store.mint({ owner, input }, ctx),
				revoke: ({ id }, ctx) => store.revoke({ owner, id }, ctx),
				decide: (input, ctx) => store.decide({ owner, input }, ctx),
				titles: ({ query }, ctx) => store.titles({ owner, query }, ctx),
				browse: (input, ctx) => store.browse({ owner, input }, ctx),
			};
		},
		{ admit: admitOwner },
	);
	contribute(host, knowledge.id("knowledge-http"), (self) => {
		const store = self.get(Shared, {});
		const limits = new Map<string, number[]>();
		const handler = async (req: HttpRequest, ctx: Parameters<typeof store.validate>[1]): Promise<HttpResponse> => {
			const reply = (status: number, data: unknown): HttpResponse => ({
				kind: "json",
				status,
				headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
				value: (status >= 400
					? { ok: false, error: typeof data === "string" ? { code: data } : data }
					: { ok: true, data }) as JsonValue,
			});
			try {
				if (req.headers.get("origin") || req.headers.get("sec-fetch-site") === "cross-site")
					return reply(403, "browser_forbidden");
				const token = /^Bearer (knw_([0-9a-f]{16})_[A-Za-z0-9_-]{43})$/i.exec(
					req.headers.get("authorization") ?? "",
				);
				if (!token?.[1] || !token[2]) return reply(401, "invalid_key");
				const id = token[2],
					digest = hash(token[1]);
				if (!(await store.validate({ id, digest }, ctx))) return reply(401, "invalid_key");
				const path = req.params["*"] ?? "",
					method = req.method.toUpperCase();
				if (path.length > 120) return reply(404, "not_found");
				const write = writeRoute(method, path),
					bucket = `${id}:${write}`,
					now = Date.now();
				const times = (limits.get(bucket) ?? []).filter((t) => t > now - 60000);
				if (times.length >= (write ? 30 : 120)) return reply(429, "rate_limited");
				times.push(now);
				limits.set(bucket, times);
				let payload: unknown = {};
				for (const name of req.query.keys())
					if (method !== "GET" || path !== "documents" || !["limit", "offset", "project"].includes(name))
						return reply(400, "invalid_query");
				if (method === "GET") payload = Object.fromEntries(req.query);
				else if (method === "PATCH" || method === "POST") {
					if (req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
						return reply(415, "json_required");
					try {
						payload = await req.json(32768);
					} catch {
						return reply(400, "invalid_json");
					}
					if (!payload || typeof payload !== "object" || Array.isArray(payload)) return reply(400, "invalid_json");
				} else return reply(405, "method_not_allowed");
				const r = await store.run({ id, digest, path, method, payload: JSON.stringify(payload) }, ctx);
				return reply(r.status, JSON.parse(r.body));
			} catch {
				return reply(503, "unavailable");
			}
		};
		const base = knowledge.route("v1");
		const route = { public: true as const, handler };
		self.contribute(Http, {
			routes: {
				[`GET ${base}/*`]: route,
				[`POST ${base}/*`]: route,
				[`PATCH ${base}/*`]: route,
				[`DELETE ${base}/*`]: route,
				[`PUT ${base}/*`]: route,
			},
		});
	});
}
