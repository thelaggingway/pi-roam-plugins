import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import type { ContextItem, ContextProvider, ContextReport } from "./contract.web.ts";
export const categories = {
	models: "Models & presets",
	context: "Context",
	development: "Development",
	workflows: "Agents & workflows",
	apps: "Connected apps",
} as const;
export function catalog(
	table: Iterable<{ plugin: string; value: readonly ContextProvider[] }>,
	bad: (plugin: string, id: string) => void,
) {
	const unique = new Map<string, ContextProvider>();
	for (const { plugin, value } of table)
		for (const p of value) {
			const namespace = plugin.slice(plugin.lastIndexOf("/") + 1);
			if (
				!p?.id?.startsWith(`${namespace}.`) ||
				!/^[-a-z0-9]+$/.test(p.id.slice(namespace.length + 1)) ||
				unique.has(p.id) ||
				!p.title ||
				!p.source ||
				!Object.hasOwn(categories, p.category) ||
				!p.surfaces?.length ||
				(p.explicit && p.inline)
			) {
				bad(plugin, p?.id ?? "?");
				continue;
			}
			unique.set(p.id, p);
		}
	return [...unique.values()].sort((a, b) => a.title.localeCompare(b.title));
}
export type Hit = { key: string; item: ContextItem; provider: ContextProvider; score: number };
export function ranked(
	providers: readonly ContextProvider[],
	reports: ReadonlyMap<string, ContextReport>,
	query: string,
	pins: readonly string[] = [],
	recent: readonly string[] = [],
) {
	const hits: Hit[] = [];
	const seen = new Set<string>();
	for (const provider of providers) {
		const items = reports.get(provider.id)?.items ?? [];
		for (const item of items.slice(0, 80)) {
			if (!item.id || !item.label || (!item.text && !item.open) || (item.text?.length ?? 0) > 4096) continue;
			const key = JSON.stringify([provider.id, item.id]);
			if (seen.has(key)) continue;
			seen.add(key);
			const score = Math.max(
				rankLabel(query, item.label),
				item.alias ? rankLabel(query, item.alias) : 0,
				rankLabel(query, item.hint ?? "") * 0.75,
				rankLabel(query, provider.title) * 0.65,
			);
			if (score || provider.category === "apps") hits.push({ key, item, provider, score });
		}
	}
	function bonus(h: Hit) {
		return (pins.includes(h.key) ? 40 : 0) + (recent.includes(h.key) ? 20 - recent.indexOf(h.key) : 0);
	}
	return hits.sort((a, b) => b.score - a.score || bonus(b) - bonus(a) || a.item.label.localeCompare(b.item.label));
}
export function remember(list: readonly string[], key: string, limit: number) {
	return [key, ...list.filter((k) => k !== key)].slice(0, limit);
}
