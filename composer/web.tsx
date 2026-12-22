// Presets on the page: their section among the person's own settings, and a button in a session's composer that takes
// one. Pi's own model picker stays as it is.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { BoltIcon } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { PresetButton } from "./button.tsx";
import { messages } from "./messages.ts";
import { composerPlugin } from "./plugin.ts";
import { PresetSection } from "./section.tsx";

export default defineFacet((_host, self) => {
	preferenceSection(self, {
		name: "presets",
		title: messages.message("presets"),
		icon: BoltIcon,
		component: PresetSection,
	});
	composerPart(self, { slot: "footer", part: composerPlugin.id("presets"), component: PresetButton });
	self.contribute(Translations, messages.translations);
});
