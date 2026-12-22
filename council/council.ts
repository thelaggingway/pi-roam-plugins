// The councils a person started, on every device.

import { arr, num, obj, type Static, str } from "@earendil-works/pi-roam/v1";
import { councilPlugin } from "./plugin.ts";

export const CouncilRun = obj({
	session: str({ max: 100 }),
	title: str({ max: 200 }),
	at: num(),
});
export type CouncilRun = Static<typeof CouncilRun>;
export const COUNCILS_MAX = 100;

export const CouncilsPreference = councilPlugin.preference<CouncilRun[]>("councils", {
	version: 1,
	schema: arr(CouncilRun, { max: COUNCILS_MAX }),
	default: [],
});
