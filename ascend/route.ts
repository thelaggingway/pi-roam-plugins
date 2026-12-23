// Ascend's piece of the address: a view, then that view's own piece. Both Pi sessions (`/session/<id>`)
// and ACP sessions (`/acp/<thingId>[/<workspaceId>]`) open inside Ascend cleanly.

import { checkValue, type SessionId, sessionOf, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { AppProps, RouteShape } from "@earendil-works/pi-roam/v1/web";

export type Spot = { readonly view: string; readonly piece: readonly string[] };

export const HOME: Spot = { view: "home", piece: [] };
/** The settings of what the address is on: a link inside Pi's settings leads to a thing or a place of its own. */
export const SETTINGS: Spot = { view: "settings", piece: [] };
/** Pi's own, whatever the address is on. */
export const ALL_SETTINGS: Spot = { view: "settings", piece: ["all"] };

const UUID = /^[0-9a-f-]{36}$/;

export const ascendRoute: RouteShape<Spot> = {
	parse: ([view = "home", ...piece]) =>
		/^[a-z][a-z-]{0,40}$/.test(view) ? { value: { view, piece }, inner: [] } : undefined,
	format: ({ view, piece }) => (view === "home" && piece.length === 0 ? [] : [view, ...piece]),
};

/** `session`, or one of its subagents' conversations. */
export function sessionSpot(session: SessionId, helper?: ConversationKey): Spot {
	return { view: "session", piece: helper === undefined ? [session] : [session, helper] };
}

/** Only a focused session workspace supplies the implicit thread. Explicit app pieces win. */
export function spotAt(
	spot: Spot,
	focus: AppProps<Spot>["focus"],
	path: readonly Pick<AppProps<Spot>["path"][number], "kind" | "workspace">[],
): Spot {
	const end = path.at(-1);
	return spot.view === "home" &&
		focus?.kind === "workspace" &&
		end?.workspace === focus.workspace &&
		end.kind === SessionWorkspace.name
		? sessionSpot(sessionOf(focus.workspace))
		: spot;
}

/** An ACP session (`acp.session`) opened inside Ascend. */
export function acpSpot(thing: ThingId, workspace?: WorkspaceId): Spot {
	return { view: "acp", piece: workspace === undefined ? [thing] : [thing, workspace] };
}

/** The subagent's conversation `spot` shows, checked: the address is a trust boundary. */
export function shownHelper({ view, piece: [, key] }: Spot): ConversationKey | undefined {
	return view === "session" && key !== undefined && checkValue(ConversationKey, key) === undefined
		? (key as ConversationKey)
		: undefined;
}

/** The Pi session `spot` shows; `undefined` for any other view. */
export function shownSession({ view, piece: [id] }: Spot): SessionId | undefined {
	return view === "session" && id !== undefined && UUID.test(id) ? (id as SessionId) : undefined;
}

/** The ACP session `spot` shows; `undefined` for any other view. */
export function shownAcp(
	{ view, piece: [thing, workspace] }: Spot,
	fallbackWorkspace: WorkspaceId,
): { readonly thing: ThingId; readonly workspace: WorkspaceId } | undefined {
	if (view !== "acp" || thing === undefined || !UUID.test(thing)) return undefined;
	const resolvedWorkspace =
		workspace !== undefined && UUID.test(workspace) ? (workspace as WorkspaceId) : fallbackWorkspace;
	return { thing: thing as ThingId, workspace: resolvedWorkspace };
}
