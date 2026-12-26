import { admin, arr, bool, int, method, obj, oneOf, opt, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { knowledge } from "./plugin.ts";
export const messages = knowledge.messages({ en: { title: "Knowledge" } });
export const Anchor = knowledge.thing("connector", {
	version: 1,
	seed: { name: "Knowledge", input: {} },
	input: obj({}),
	ticks: { view: { label: messages.message("title"), atLeast: admin, for: "people", gives: [] } },
});
// Immutable v1 storage enum for library and shared-cards. Restrict inputs separately.
export const domains = [
	"Projects",
	"Infrastructure",
	"Decisions",
	"Playbooks",
	"Research",
	"Personal",
	"WyrdWerk",
] as const;
export const sharedDomains = domains.filter((d) => d !== "Personal");
const legacyDomain = oneOf(...domains);
const note = {
	domain: oneOf(...domains),
	project: str({ min: 1, max: 72 }),
	title: str({ min: 1, max: 120 }),
	body: str({ min: 1, max: 6000 }),
	source: str({ min: 1, max: 400 }),
};
export const Note = obj(note);
export const SharedInput = obj({ ...note, domain: oneOf(...sharedDomains) });
export type Note = Static<typeof Note>;
const id = str({ min: 1, max: 128 });
const revision = { ...note, at: int(), session: str(), version: int() };
export const Page = obj({
	...revision,
	id,
	history: arr(obj(revision)),
	remote: opt(id),
	synced: opt(int()),
	pending: opt(int()),
});
export type Page = Static<typeof Page>;
export const Proposal = obj({ ...note, id, session: id, at: int(), base: int(), original: opt(id) });
export type Proposal = Static<typeof Proposal>;
export const Book = obj({
	enabled: bool(),
	assisted: bool(),
	pages: arr(Page),
	drafts: arr(Proposal),
	base: str(),
	port: int(),
});
export type Book = Static<typeof Book>;
export const Link = obj({
	port: int({ min: 1024, max: 65535 }),
	base: str({ min: 1, max: 100, pattern: "^[a-zA-Z0-9_-]+$" }),
	key: str({ min: 1, max: 1024 }),
});
export const Query = obj({ query: str({ min: 1, max: 220 }), project: opt(str({ max: 72 })) });
export type Query = Static<typeof Query>;
export const Hits = obj({ pages: arr(obj({ ...revision, id })) });
// Old schema remains readable only for one-time reconciliation. No legacy write endpoint.
export const Settings = obj({ enabled: bool(), assisted: bool(), base: str(), port: int(), remaining: int() });
export const Match = oneOf("current", "history", "conflict", "missing", "blocked");
export const Review = obj({
	generation: int(),
	items: arr(obj({ ...note, domain: legacyDomain, id, draft: bool(), versions: int(), linked: bool(), match: Match })),
});
export type Review = Static<typeof Review>;
export const LegacyRef = { generation: int(), id, draft: bool() };
export const KnowledgeSettings = knowledge.remote("shared-settings", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { book: Settings },
	methods: {
		enable: method(obj({ enabled: bool(), assisted: opt(bool()) })),
		reviewLegacy: method(obj({}), Review),
		importLegacy: method(
			obj({ ...LegacyRef, source: str({ max: 100 }), verified: bool() }),
			obj({ id, version: int(), indexed: bool() }),
		),
		retireLegacy: method(obj({ ...LegacyRef, title: str(), discard: bool() })),
		connect: method(Link),
		disconnect: method(obj({})),
	},
});
// New endpoint: old draft-only workers must never publish by accident.
export const Capture = obj({
	...note,
	domain: oneOf(...sharedDomains),
	expectedVersion: int({ min: 0 }),
	documentId: opt(id),
});
export const Receipt = obj({ id, version: int(), indexed: bool() });
export const Agent = knowledge.remote("shared-agent", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { assisted: method(obj({}), bool()), capture: method(Capture, Receipt), recall: method(Query, Hits) },
});

export const embeddingPreset = {
	provider: "Bifrost",
	base: "http://127.0.0.1:8083/v1",
	model: "Neuralwatt/qwen3-embedding-8b",
	dimensions: 4096,
} as const;
export const EmbeddingStatus = obj({ revision: int(), configured: bool() });
export const Embeddings = knowledge.remote("embeddings", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { status: EmbeddingStatus },
	methods: {
		save: method(obj({ revision: int(), key: str({ min: 1, max: 1024 }) })),
		remove: method(obj({ revision: int() })),
		activateLite: method(obj({ revision: int() })),
		test: method(obj({ revision: int() })),
	},
});
