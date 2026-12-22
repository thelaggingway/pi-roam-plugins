// The swarms a person started, on every device.

import { arr, num, obj, type Static, str } from "@earendil-works/pi-roam/v1";
import { swarmPlugin } from "./plugin.ts";

export const SwarmRun = obj({
	session: str({ max: 100 }),
	title: str({ max: 200 }),
	at: num(),
});
export type SwarmRun = Static<typeof SwarmRun>;
export const SWARMS_MAX = 100;

export const SwarmsPreference = swarmPlugin.preference<SwarmRun[]>("swarms", {
	version: 1,
	schema: arr(SwarmRun, { max: SWARMS_MAX }),
	default: [],
});
