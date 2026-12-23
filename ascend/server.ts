// Ascend on the server: its list of sessions, what a person set of its look, and what they keep about their sessions.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveSelections } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { EverySession } from "./contract.ts";
import { LensesPreference } from "./lenses.ts";
import { LookPreference } from "./look.ts";
import { forgetSession, serveTriage } from "./triage.server.ts";
import { serveAgentTriage } from "./triage-agent.server.ts";

export default defineFacet((host, self) => {
	serveSelections(host, [EverySession]);
	serveTriage(host);
	serveAgentTriage(host);
	self.contribute(SessionRemoved, forgetSession);
	self.contribute(Preferences, [LookPreference, LensesPreference]);
});
