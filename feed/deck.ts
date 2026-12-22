// The feed's order: dealt when it opens, the ones waiting on a person first; one that joins later goes to the end, and
// one that was read stays where it is until the feed is dealt anew.

import type { Session } from "../shared/sessions/sessions.ts";

type Listed = Pick<Session, "id" | "state">;

/** First a question or a failure, then an answer not read, then work under way, then the rest. */
const RANK: Readonly<Record<Session["state"], number>> = { waiting: 0, failed: 0, ready: 1, working: 2, quiet: 3 };

export const FEEDS = [
	{ key: "you", label: "For you", holds: ({ state }: Listed) => state !== "quiet" },
	{ key: "working", label: "Working", holds: ({ state }: Listed) => state === "working" },
	{ key: "all", label: "All", holds: () => true },
] as const;
export type FeedKey = (typeof FEEDS)[number]["key"];
export type Deck = { readonly feed: FeedKey; readonly ids: readonly string[] };

/** `deck` with what `rows` adds to it; the same object when nothing does. */
export function dealt(deck: Deck, feed: FeedKey, rows: readonly Listed[]): Deck {
	const holds = FEEDS.find(({ key }) => key === feed)!.holds;
	const known = new Set(deck.feed === feed ? deck.ids : []);
	const joins = rows.filter((row) => holds(row) && !known.has(row.id)).sort((a, b) => RANK[a.state] - RANK[b.state]);
	if (joins.length === 0 && deck.feed === feed) return deck;
	return { feed, ids: [...(deck.feed === feed ? deck.ids : []), ...joins.map(({ id }) => id as string)] };
}
