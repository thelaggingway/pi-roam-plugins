import type { Book, Note, Page, Query } from "./contract.ts";
export const empty = (): Book => ({ enabled: false, assisted: false, pages: [], drafts: [], base: "", port: 0 });
const norm = (s: string) => s.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");
export const identity = (n: Note) => JSON.stringify([n.domain, norm(n.project), norm(n.title)]);
export function clean(n: Note): Note {
	const note = {
		domain: n.domain,
		title: n.title.trim(),
		project: n.project.trim(),
		body: n.body.trim(),
		source: n.source.trim(),
	};
	if (Object.values(note).some((v) => !v) || /[\r\n]/.test(note.title + note.project + note.source))
		throw Error("Complete every field and keep metadata on one line.");
	if (
		/-----BEGIN [^\n]*PRIVATE KEY|\b(?:bearer\s+\S{6,}|gh[pousr]_\w{15,}|github_pat_\w+|sk-[\w-]{12,}|(?:password|secret|token|api[_-]?key)\s*[:=]\s*\S+)|https?:\/\/[^/\s]*@/i.test(
			Object.values(note).join("\n"),
		)
	)
		throw Error("Remove possible credentials before saving.");
	return note;
}
export function propose(b: Book, n: Note, session: string, id: string, at: number) {
	if (!b.enabled) throw Error("Session access disabled.");
	const note = clean(n);
	const key = identity(note);
	const match = b.drafts.find(
		(d) => identity(d) === key && d.session === session && d.body === note.body && d.source === note.source,
	);
	if (match) return match.id;
	if (b.drafts.length >= 32) throw Error("Review pending proposals first.");
	const prior = b.pages.find((p) => identity(p) === key);
	const base = prior?.version ?? 0;
	b.drafts.unshift({ ...note, at, id, session, base, ...(prior ? { original: prior.id } : {}) });
	return id;
}
export function versionOf(p: Page) {
	const { domain, project, title, body, source, version, at, session } = p;
	return { domain, project, title, body, source, version, at, session };
}
export function save(b: Book, n: Note, base: number, id: string, at: number, draft?: string, original?: string) {
	const note = clean(n);
	const key = identity(note);
	const prior = b.pages.find((p) => identity(p) === key);
	const d = b.drafts.find((x) => x.id === draft);
	if (draft && (!d || identity(d) !== key || d.base !== base))
		throw Error("Proposal changed. Review the current page.");
	if (prior?.id !== (d ? d.original : original) || (prior?.version ?? 0) !== base || prior?.pending)
		throw Error("Page changed or publishing. Review the current revision.");
	if (!prior && b.pages.length >= 120) throw Error("Notebook full. Export and remove old pages.");
	const page: Page = {
		...note,
		id: prior?.id ?? id,
		at,
		version: base + 1,
		session: d?.session ?? "",
		history: prior ? [versionOf(prior), ...prior.history].slice(0, 3) : [],
		...(prior?.remote ? { remote: prior.remote, synced: prior.synced } : {}),
	};
	if (!prior || prior.body !== note.body || prior.source !== note.source)
		b.pages = [page, ...b.pages.filter((p) => p !== prior)];
	if (d) b.drafts = b.drafts.filter((p) => p !== d);
}
export function recall(b: Book, { query, project }: Query, rank?: readonly string[]) {
	const words = [...new Set(norm(query).split(/\s+/).filter(Boolean))];
	if (!words.length) throw Error("Enter a search term.");
	const pages = b.pages
		.filter((p) => !project || norm(p.project) === norm(project))
		.map((p) => {
			const heading = norm(`${p.domain} ${p.project} ${p.title}`);
			const body = norm(`${p.body} ${p.source}`);
			const index = p.remote && rank ? rank.indexOf(p.remote) : -1;
			return {
				p,
				score: rank
					? index < 0
						? 0
						: rank.length - index
					: words.reduce((sum, w) => sum + (heading.includes(w) ? 4 : body.includes(w) ? 1 : 0), 0),
			};
		})
		.filter((x) => x.score > 0)
		.sort((a, b) => b.score - a.score || b.p.at - a.p.at)
		.slice(0, 5)
		.map(({ p }) => ({ ...versionOf(p), id: p.id }));
	return { pages };
}
export const markdown = (n: Note) => `# ${n.title}\n\n${n.domain} · ${n.project}\n\n${n.body}\n\nSource: ${n.source}`;
