// The teams a person started, on every device.

import { arr, num, obj, oneOf, type Static, str } from "@earendil-works/pi-roam/v1";
import { teamsPlugin } from "./plugin.ts";

/** The teams a person started, the newest first: which sessions they are, and who was asked to be in them. */
export const Team = obj({
	session: str({ max: 100 }),
	kind: oneOf("council", "swarm"),
	title: str({ max: 200 }),
	at: num(),
});
export type Team = Static<typeof Team>;
export const TEAMS_MAX = 100;

export const TeamsPreference = teamsPlugin.preference<Team[]>("teams", {
	version: 1,
	schema: arr(Team, { max: TEAMS_MAX }),
	default: [],
});
