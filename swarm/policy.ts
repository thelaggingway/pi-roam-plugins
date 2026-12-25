import { type Board, type Effort, LIMIT, type Policy, type Profile, type Space, type Thread } from "./spaces.ts";

export const priority: readonly Effort[] = ["medium", "high", "xhigh", "max"];
export function senior(model: string) {
	return /astra|opus/i.test(model);
}
export function effort(p: Profile, complex: boolean): Effort | undefined {
	const allowed = priority.filter((l) => p.levels.includes(l) && (p.role !== "build" || l !== "medium"));
	return complex ? allowed.at(-1) : allowed[0];
}
export function validatePolicy(p: Policy) {
	if (!p.name.trim() || p.profiles.filter((row) => row.role === "lead").length !== 1)
		throw Error("Choose one Lead and a space name.");
	if (new Set(p.profiles.map((row) => row.alias)).size !== p.profiles.length)
		throw Error("A profile may only have one role.");
	for (const row of p.profiles) {
		if (!effort(row, false) || !row.provider.trim() || !row.model.trim() || !row.alias.trim())
			throw Error("A profile has no eligible model or effort.");
		if (row.role === "build" && senior(row.model)) throw Error("Senior models are restricted to Lead or review.");
		if (row.provider.startsWith("acp:") && !p.folder.trim().startsWith("/"))
			throw Error("Choose an absolute local ACP folder.");
	}
}
export function occupying(t: Thread) {
	return t.role !== "lead" && ["starting", "active", "uncertain"].includes(t.phase);
}
export function active(board: Board) {
	return board.spaces.flatMap((s) => s.threads.filter(occupying));
}
// Resolve capacity and placement in the same transaction that inserts the reservation.
export function choose(board: Board, s: Space, role: "build" | "review", alias: string, native = false) {
	if (s.archived || !s.threads.some((t) => t.role === "lead" && t.target)) throw Error("Space is not active.");
	const busy = active(board);
	if (busy.length >= LIMIT || s.threads.filter(occupying).length >= s.policy.limit)
		throw Error("All slots occupied. Refresh status before trying again.");
	const eligible = s.policy.profiles.filter(
		(p) => p.role === role && (!native || !p.provider.startsWith("acp:")) && (!alias || p.alias === alias),
	);
	const score = (p: Profile) => {
		let providerLoad = 0,
			modelLoad = 0,
			used = 0;
		for (const space of board.spaces) {
			const aliases = new Map(space.policy.profiles.map((row) => [row.alias, row]));
			for (const t of space.threads) {
				const route = aliases.get(t.alias);
				if (route?.provider !== p.provider) continue;
				if (occupying(t)) {
					providerLoad++;
					if (route.model === p.model) modelLoad++;
				}
				if (route.model === p.model) used++;
			}
		}
		return [providerLoad, modelLoad, used] as const;
	};
	const chosen = eligible
		.map((p) => ({ p, rank: score(p) }))
		.sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.rank[2] - b.rank[2])[0];
	if (!chosen) throw Error("No approved profile for this role.");
	return chosen.p;
}
