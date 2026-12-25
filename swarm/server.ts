import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { serveSpaces } from "./spaces.server.ts";
import { SwarmsPreference } from "./swarm.ts";

export default defineFacet((_host, self) => {
	serveSpaces(_host);
	self.contribute(Preferences, [SwarmsPreference]);
});
