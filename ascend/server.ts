import { serveAcpAutomation } from "./history.server.ts";
// Ascend on the server: its list of sessions, what a person set of its look, and what they keep about their sessions.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveSelections } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { EverySession } from "./contract.ts";
import { LensesPreference } from "./lenses.ts";
import { ChatDensity, LookPreference, MobileLayout } from "./look.ts";
import { forgetPulls, servePulls } from "./pulls.server.ts";
import { forgetSession, serveTriage } from "./triage.server.ts";
import { serveAgentTriage } from "./triage-agent.server.ts";

export default defineFacet((host, self) => {
	serveSelections(host, [EverySession]);
	serveTriage(host);
	servePulls(host);
	serveAgentTriage(host);
	serveAcpAutomation(host);
	self.contribute(SessionRemoved, async (session, ctx) => {
		await forgetSession(session, ctx);
		await forgetPulls(session, ctx);
	});
	self.contribute(Preferences, [LookPreference, LensesPreference, ChatDensity, MobileLayout]);
});
