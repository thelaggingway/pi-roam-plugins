// Model Picker & Presets on the page:
// - Replaces Pi Roam's `ModelPicker` token with the T3-style horizontal-tabbed picker (providers + Favorites ★
//   + inline reasoning + ACP launch tabs on Home)
// - Keeps the `@` quick-preset button in session composers and the Presets settings section.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { BoltIcon, Components, command, componentOf } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { ModelPicker } from "@earendil-works/pi-roam/v1/web/providers";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { ContextProviders } from "../context-hub/contract.web.ts";
import { PresetButton } from "./button.tsx";
import { OpenModelPickerCommand } from "./commands.web.ts";
import { PresetReferences } from "./context.tsx";
import { type EffortSource, EffortSources } from "./effort-contract.web.ts";
import { ComposerHistoryBridge } from "./history.tsx";
import { InlinePreset, PresetSource } from "./inline.tsx";
import { messages } from "./messages.ts";
import { TabbedModelPicker } from "./model-picker.tsx";
import { composerPlugin } from "./plugin.ts";
import { PresetSection } from "./section.tsx";

export default defineFacet((host, self) => {
	host.serve(EffortSources, {
		compose: (table, { report }) => {
			const sources = new Map<string, EffortSource>();
			for (const { plugin, value } of table)
				for (const source of value) {
					if (!source?.id || !source.component || sources.has(source.id))
						report({ message: "Invalid or duplicate effort source", plugins: [plugin] });
					else sources.set(source.id, source);
				}
			return [...sources.values()];
		},
	});
	command(self, OpenModelPickerCommand);
	self.contribute(ContextProviders, [
		{
			id: "composer.presets",
			title: "Presets",
			description: "Insert an alias, then choose Apply or New ACP.",
			category: "models",
			surfaces: ["home", "session"],
			source: PresetReferences,
		},
	]);
	self.contribute(Components, [componentOf(ModelPicker, TabbedModelPicker, { replaces: true })]);
	preferenceSection(self, {
		name: "presets",
		title: messages.message("presets"),
		icon: BoltIcon,
		component: PresetSection,
	});
	composerPart(self, {
		slot: "suggestions",
		part: composerPlugin.id("preset-aliases"),
		trigger: { character: "@", spaces: 2 },
		completes: { kind: "text", title: messages.message("presets"), source: PresetSource },
	});
	composerPart(self, { slot: "controls", part: composerPlugin.id("apply-preset"), component: InlinePreset });
	composerPart(self, { slot: "footer", part: composerPlugin.id("presets"), component: PresetButton });
	composerPart(self, { slot: "below", part: composerPlugin.id("history"), component: ComposerHistoryBridge });
	self.contribute(Translations, messages.translations);
});
