import type { Book, Note } from "./contract.ts";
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
export const markdown = (n: Note) => `# ${n.title}\n\n${n.domain} · ${n.project}\n\n${n.body}\n\nSource: ${n.source}`;
