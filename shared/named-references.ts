import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import type { ContextItem } from "../context-hub/contract.web.ts";

type Named = {
	id: string;
	name: string;
	hint?: string;
	omit?: boolean;
	open?: ContextItem["open"];
	openLabel?: string;
};
/** Use the full authorized directory for collisions, even when some rows have native chips instead. */
export function namedReferences(
	namespace: string,
	title: string,
	rows: readonly Named[],
	query: string,
): ContextItem[] {
	const groups = new Map<string, string[]>();
	const entries = rows.flatMap((row) => {
		const name = row.name.trim();
		if (!name) return [];
		const slug = Array.from(
			name
				.normalize("NFKC")
				.toLowerCase()
				.replace(/[^\p{L}\p{N}]+/gu, "-"),
		)
			.slice(0, 96)
			.join("")
			.replace(/^-|-$/g, "");
		const group = groups.get(slug) ?? [];
		group.push(row.id);
		groups.set(slug, group);
		return [{ row, name, slug, group }];
	});
	const base = rankLabel(query, title) * 0.65;
	return entries
		.filter(({ row }) => !row.omit)
		.map(({ row, name, slug, group }) => {
			const { id, hint, open, openLabel } = row;
			let suffix = "";
			if (!slug || group.length > 1) {
				let size = 6;
				while (size < id.length && group.some((other) => other !== id && other.endsWith(id.slice(-size))))
					size += 2;
				suffix = `~${id.slice(-size)}`;
			}
			const alias = (slug || namespace) + suffix;
			const text = `@${namespace}:${alias}`;
			const item: ContextItem = {
				id,
				label: suffix ? `${name}${hint ? ` · ${hint}` : ""} · ${suffix}` : name,
				alias,
				text,
				hint: hint ? `${hint} · ${text}` : text,
				...(open && openLabel ? { open, openLabel } : {}),
			};
			return {
				item,
				score: Math.max(
					base,
					rankLabel(query, item.label),
					rankLabel(query, alias),
					rankLabel(query, item.hint ?? "") * 0.75,
				),
			};
		})
		.filter((hit) => hit.score > 0)
		.sort((a, b) => b.score - a.score)
		.slice(0, 80)
		.map((hit) => hit.item);
}
