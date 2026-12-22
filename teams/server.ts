// Teams on the server: what a person set of it.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { TeamsPreference } from "./team.ts";

export default defineFacet((_host, self) => {
	self.contribute(Preferences, [TeamsPreference]);
});
