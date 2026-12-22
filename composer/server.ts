// Declares the presets to the preferences plugin, which stores them for each person.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { Presets } from "./presets.ts";

export default defineFacet((_host, self) => {
	self.contribute(Preferences, [Presets]);
});
