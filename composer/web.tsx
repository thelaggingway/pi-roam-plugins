// Model Picker & Presets on the page:
// - Replaces Pi Roam's `ModelPicker` token with the T3-style horizontal-tabbed picker (providers + Favorites ★
//   + inline reasoning + ACP launch tabs on Home)
// - Keeps the `@` quick-preset button in session composers and the Presets settings section.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { BoltIcon, Components, command, componentOf } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { ModelPicker } from "@earendil-works/pi-roam/v1/web/providers";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { PresetButton } from "./button.tsx";
import { OpenModelPickerCommand } from "./commands.web.ts";
import { ComposerHistoryBridge } from "./history.tsx";
import { messages } from "./messages.ts";
import { TabbedModelPicker } from "./model-picker.tsx";
import { composerPlugin } from "./plugin.ts";
import { PresetSection } from "./section.tsx";

export default defineFacet((_host, self) => {
	command(self, OpenModelPickerCommand);
	self.contribute(Components, [componentOf(ModelPicker, TabbedModelPicker, { replaces: true })]);
	preferenceSection(self, {
		name: "presets",
		title: messages.message("presets"),
		icon: BoltIcon,
		component: PresetSection,
	});
	composerPart(self, { slot: "footer", part: composerPlugin.id("presets"), component: PresetButton });
	composerPart(self, { slot: "footer", part: composerPlugin.id("history"), component: ComposerHistoryBridge });
	self.contribute(Translations, messages.translations);
});
