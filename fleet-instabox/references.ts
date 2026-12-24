import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";

type Device = { readonly thing: string; readonly name: string; readonly hidden?: boolean };
/** The slug is a draft label, never a routing key. Resolve collisions against the full visible directory. */
export function machineReferences(rows: readonly Device[], query: string) {
	const seen = new Map<string, number>();
	const devices = rows
		.filter((row) => !row.hidden)
		.map(({ name, thing }) => {
			const slug = name
				.normalize("NFKC")
				.toLowerCase()
				.replace(/[^\p{L}\p{N}]+/gu, "-")
				.replace(/^-|-$/g, "")
				.slice(0, 96);
			seen.set(slug, (seen.get(slug) ?? 0) + 1);
			return { name, thing, slug };
		});
	const prefix = rankLabel(query, "InstaBox devices") >= 80;
	return devices
		.map(({ name, thing, slug }) => {
			// Pi thing IDs, never credentials or cloud connection details. The tilde cannot occur in normal slugs.
			const alias = slug && seen.get(slug) === 1 ? slug : `${slug || "vm"}~${thing}`;
			const score = Math.max(rankLabel(query, alias), rankLabel(query, name));
			return { id: thing, label: name || alias, alias, text: `@instabox:${alias}`, score };
		})
		.filter((item) => prefix || item.score > 0)
		.sort((a, b) => b.score - a.score)
		.slice(0, 80);
}
