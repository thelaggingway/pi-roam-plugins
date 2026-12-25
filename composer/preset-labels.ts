import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { aliasOf, choiceOf, isAcp, type Preset } from "./presets.ts";

/** Resolve against the same scoped offer as Apply. Never persist a label as a routing ID. */
export function presetDisplay(p: Preset, rows: readonly ProviderRows[]) {
	const choice = choiceOf(p, rows);
	const row = choice && rows.find((r) => r.provider === choice.provider);
	const name = row?.models.find((m) => m.model === p.model)?.name || p.model;
	const provider = row?.name || row?.providerName;
	const level = isAcp(p) ? `ACP · ${p.acpLevel || "default"}` : p.thinking;
	return { name, hint: [name, provider, level].filter(Boolean).join(" · "), lookup: aliasOf(name) };
}

/** Context pins and inserted references keep their stable keys across catalog updates. */
export function presetReference(p: Preset, rows: readonly ProviderRows[]) {
	const { hint, lookup } = presetDisplay(p, rows);
	return { id: p.alias, label: `@${p.alias}`, alias: lookup, hint, preview: hint, text: `@${p.alias}` };
}
export function presetCompletion(p: Preset, rows: readonly ProviderRows[], query: string) {
	const { name, hint, lookup } = presetDisplay(p, rows);
	const score = Math.max(
		rankLabel(query, p.alias),
		Math.min(79, Math.max(rankLabel(query, name), rankLabel(query, lookup))),
	);
	if (query !== "" && score < 50) return [];
	const label = `@${p.alias}`;
	return [{ key: p.alias, label, score, insert: `${label} `, hint }];
}
