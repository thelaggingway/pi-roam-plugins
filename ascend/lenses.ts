// Saved filter lenses persisted per person across all devices.

import { arr, bool, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { ascendPlugin } from "./plugin.ts";

export const LENSES_MAX = 24;

export const SavedLensFilter = obj({
	query: str({ max: 200 }),
	statuses: opt(arr(oneOf("you", "working", "needs", "idle", "settled", "archived"), { max: 6 })),
	/** Legacy single-status field kept optional so older saved lenses decode cleanly. */
	status: opt(oneOf("open", "working", "needs", "settled", "archived")),
	timeWindow: oneOf("all", "1h", "6h", "24h", "7d", "custom"),
	timeDirection: oneOf("within", "older"),
	customHours: str({ max: 24 }),
	projects: arr(str({ max: 100 }), { max: 50 }),
	groups: arr(str({ max: 60 }), { max: 50 }),
	labels: arr(str({ max: 40 }), { max: 50 }),
	machines: arr(str({ max: 100 }), { max: 50 }),
	vmOnly: opt(bool()),
});

export const SavedLens = obj({
	id: str({ min: 1, max: 64 }),
	name: str({ min: 1, max: 48 }),
	filter: SavedLensFilter,
});
export type SavedLens = Static<typeof SavedLens>;

export const LensesPreference = ascendPlugin.preference<SavedLens[]>("lenses", {
	version: 1,
	schema: arr(SavedLens, { max: LENSES_MAX }),
	default: [],
});
