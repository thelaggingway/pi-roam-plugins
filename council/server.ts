import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { CouncilsPreference } from "./council.ts";

export default defineFacet((_host, self) => {
	self.contribute(Preferences, [CouncilsPreference]);
});
