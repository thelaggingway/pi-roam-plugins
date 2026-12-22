// Ascend's piece of the address: a view, then that view's own piece. A session is a view with its id.

import { checkValue, type SessionId } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

export type Spot = { readonly view: string; readonly piece: readonly string[] };

export const HOME: Spot = { view: "home", piece: [] };
/** The settings of what the address is on: a link inside Pi's settings leads to a thing or a place of its own. */
export const SETTINGS: Spot = { view: "settings", piece: [] };
/** Pi's own, whatever the address is on. */
export const ALL_SETTINGS: Spot = { view: "settings", piece: ["all"] };

export const ascendRoute: RouteShape<Spot> = {
	parse: ([view = "home", ...piece]) =>
		/^[a-z][a-z-]{0,40}$/.test(view) ? { value: { view, piece }, inner: [] } : undefined,
	format: ({ view, piece }) => (view === "home" && piece.length === 0 ? [] : [view, ...piece]),
};

/** `session`, or one of its subagents' conversations. */
export function sessionSpot(session: SessionId, helper?: ConversationKey): Spot {
	return { view: "session", piece: helper === undefined ? [session] : [session, helper] };
}

/** The subagent's conversation `spot` shows, checked: the address is a trust boundary. */
export function shownHelper({ view, piece: [, key] }: Spot): ConversationKey | undefined {
	return view === "session" && key !== undefined && checkValue(ConversationKey, key) === undefined
		? (key as ConversationKey)
		: undefined;
}

/** The session `spot` shows; `undefined` for any other view. */
export function shownSession({ view, piece: [id] }: Spot): SessionId | undefined {
	// Cast: an id's characters, checked; its own hold says whether it is a session the reader may see.
	return view === "session" && id !== undefined && /^[0-9a-f-]{36}$/.test(id) ? (id as SessionId) : undefined;
}
