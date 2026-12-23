// The feed's order: dealt when it opens, the ones waiting on a person first; one that joins later goes to the end, and
// one that was read stays where it is until the feed is dealt anew. Settled sessions drop out of active feeds and
// appear in the dedicated `settled` mode.

import type { Session } from "../shared/sessions/sessions.ts";

type Listed = Pick<Session, "id" | "state"> & { readonly away?: boolean; readonly unread?: boolean };

/** First a question or a failure, then an answer not read, then work under way, then the rest. */
const RANK: Readonly<Record<Session["state"], number>> = { waiting: 0, failed: 0, ready: 1, working: 2, quiet: 3 };

function rankOf(row: Listed): number {
	return row.state === "quiet" && row.unread === true ? 1 : RANK[row.state];
}

export const FEEDS = [
	{
		key: "you",
		label: "For you",
		holds: ({ state, away, unread }: Listed) => away !== true && (state !== "quiet" || unread === true),
	},
	{ key: "working", label: "Working", holds: ({ state, away }: Listed) => away !== true && state === "working" },
	{ key: "all", label: "All", holds: ({ away }: Listed) => away !== true },
	{ key: "settled", label: "Settled", holds: ({ away }: Listed) => away === true },
] as const;
export type FeedKey = (typeof FEEDS)[number]["key"];
export type Deck = { readonly feed: FeedKey; readonly ids: readonly string[] };

export type ActionCue = {
	readonly label: string;
	readonly tone: "wait" | "fail" | "ready" | "live" | "muted";
};

/** Explicit next-action label for a Feed card so human triage responsibility is obvious at a glance. */
export function actionCueOf(state: Session["state"], away: boolean, unread = false): ActionCue {
	if (state === "waiting") return { label: "Needs your answer", tone: "wait" };
	if (state === "failed") return { label: "Review failure", tone: "fail" };
	if (state === "ready" || (state === "quiet" && unread)) return { label: "Review result", tone: "ready" };
	if (state === "working") return { label: "Running", tone: "live" };
	if (away) return { label: "Settled", tone: "muted" };
	return { label: "No action", tone: "muted" };
}

/** `deck` with what `rows` adds (and drops cards whose away/settled state no longer fits); same object if unchanged. */
export function dealt(deck: Deck, feed: FeedKey, rows: readonly Listed[], exact = false): Deck {
	const holds = FEEDS.find(({ key }) => key === feed)!.holds;
	const byId = new Map(rows.map((row) => [row.id as string, row]));
	const kept =
		deck.feed === feed
			? deck.ids.filter((id) => {
					const row = byId.get(id);
					if (row === undefined) return false;
					if (exact) return true;
					return feed === "settled" ? row.away === true : row.away !== true;
				})
			: [];
	const known = new Set(kept);
	const joins = rows
		.filter((row) => (exact || holds(row)) && !known.has(row.id))
		.sort((a, b) => rankOf(a) - rankOf(b));
	if (joins.length === 0 && deck.feed === feed && kept.length === deck.ids.length) return deck;
	return { feed, ids: [...kept, ...joins.map(({ id }) => id as string)] };
}
