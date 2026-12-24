import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import type { ContextItem } from "../context-hub/contract.web.ts";
import type { Repository } from "./contract.ts";
export function items(rows: readonly Repository[], query: string): ContextItem[] {
	const group = rankLabel(query, "GitHub repositories") * 0.65;
	return rows
		.map((row) => {
			const alias = row.name.split("/")[1] ?? row.name;
			return { row, alias, score: Math.max(group, rankLabel(query, alias), rankLabel(query, row.name)) };
		})
		.filter((hit) => hit.score > 0)
		.sort((a, b) => b.score - a.score)
		.slice(0, 80)
		.map(({ row, alias }) => ({
			id: row.id,
			label: row.name,
			alias,
			hint: row.visibility,
			preview: row.description || `https://github.com/${row.name}`,
			text: `@github:${row.name}`,
		}));
}
