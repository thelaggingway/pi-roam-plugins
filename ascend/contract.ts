// The app, what a person keeps about their sessions, and the app's list: every session anywhere below Pi, the last touched first.

import {
	arr,
	bool,
	int,
	method,
	obj,
	oneOf,
	opt,
	PersonId,
	Server,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ascendPlugin } from "./plugin.ts";

export const AscendApp = ascendPlugin.app("app");

export const EverySession = ascendPlugin.selection("sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});

/**
 * What a person set aside or put together about one session: theirs alone, the same on every device. Its columns too, so
 * its bounds stand on the methods.
 */
export const TRIAGE_FIELDS = {
	session: SessionId,
	pinned: bool(),
	/** Marked unread by hand; Pi's own read mark only moves on. */
	unread: bool(),
	/** Done with, as of then: an answer after it brings the session back. 0: not. */
	settledAt: int(),
	/** Out of the way until then. 0: not. */
	snoozedUntil: int(),
	/** The group it is in; "": none. */
	group: str(),
	/** The session it is nested under; "": none. */
	parent: str(),
	/** Its place among the tabs; 0: no tab. */
	tab: int(),
};
export const Triage = obj(TRIAGE_FIELDS);
export type Triage = Static<typeof Triage>;

export const COLORS = ["gray", "red", "orange", "green", "blue", "violet"] as const;
export const SessionGroup = obj({ id: str({ max: 40 }), name: str({ min: 1, max: 60 }), color: oneOf(...COLORS) });
export type SessionGroup = Static<typeof SessionGroup>;

/** A manual label attached by a person to a session (many-to-many). */
export const SessionLabel = obj({ session: SessionId, label: str({ min: 1, max: 32 }) });
export type SessionLabel = Static<typeof SessionLabel>;

/** Replaces a session's manual labels (trimmed & deduped server-side). */
export const LABELS_CHANGE = {
	session: SessionId,
	labels: arr(str({ min: 1, max: 32 }), { max: 20 }),
};

/** Links a parent session to its private ephemeral Side chat (BTW) session (hidden from sidebar & Feed). */
export const BtwLink = obj({ parent: SessionId, btw: SessionId });
export type BtwLink = Static<typeof BtwLink>;

export const BTW_CHANGE = {
	parent: SessionId,
	btw: opt(SessionId),
};

/** A change of one session's triage: what is given changes, the rest stays. */
export const TRIAGE_CHANGE = {
	session: SessionId,
	pinned: opt(bool()),
	unread: opt(bool()),
	settled: opt(bool()),
	snoozedUntil: opt(int({ min: 0 })),
	/** A group of the person's; "" takes it out. */
	group: opt(str({ max: 40 })),
	/** Nests it under a session of its own, one level deep; "" puts it back on its own. */
	parent: opt(str({ max: 40 })),
	/** Gives it a tab at the end, or takes its tab. */
	tab: opt(bool()),
};
/** A group to make, or with `id` to change. */
export const GROUP_CHANGE = {
	id: opt(str({ max: 40 })),
	name: str({ min: 1, max: 60 }),
	color: oneOf(...COLORS),
};

/** A person's own order over their sessions. Nobody else reads it, and it changes nothing of a session. */
export const MyTriage = ascendPlugin.remote("my-triage", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: {
		smart: str(),
		smartOwner: bool(),

		rows: arr(Triage),
		groups: arr(SessionGroup),
		labels: arr(SessionLabel),
		btwLinks: arr(BtwLink),
	},
	methods: {
		previewReady: method(obj({ session: SessionId }), bool()),
		previewSmart: method(
			obj({
				id: str({ min: 1, max: 80 }),
				acp: bool(),
				includeAcpNames: opt(bool()),
				previewWorker: opt(SessionId),
				engine: str({ max: 80 }),
				titles: bool(),
				labels: bool(),
			}),
			obj({ name: str(), title: str(), labels: LABELS_CHANGE.labels, token: str(), note: str() }),
		),
		applyPreview: method(obj({ token: str({ min: 1, max: 80 }) })),
		saveSmart: method(obj({ json: str({ max: 64000 }), provision: opt(bool()) })),
		set: method(obj(TRIAGE_CHANGE)),
		wake: method(obj({ session: SessionId, until: int() })),
		/** Replaces the manual labels attached to one session. */
		setLabels: method(obj(LABELS_CHANGE)),
		/** Associates or clears a private Side chat (BTW) session for a parent session. */
		setBtw: method(obj(BTW_CHANGE)),
		/** The group's id. */
		saveGroup: method(obj(GROUP_CHANGE), obj({ id: str() })),
		/** Deletes a group; its sessions stay, in none. */
		dropGroup: method(obj({ id: str({ max: 40 }) })),
	},
});
