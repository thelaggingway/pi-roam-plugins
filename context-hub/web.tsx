import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, componentOf } from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { catalog } from "./catalog.ts";
import { BrowseContext, CompleteContext, ContextProviders } from "./contract.web.ts";
import { BrowserButton, NativeButton } from "./picker.tsx";
import { contextHub } from "./plugin.ts";
import { PluginSource } from "./plugins.tsx";
import { Complete, NativeComplete } from "./sources.tsx";

const messages = contextHub.messages({ en: { title: "Context" } });
export default defineFacet((host, self) => {
	host.serve(ContextProviders, {
		compose: (table, { report }) =>
			catalog(table, (plugin, id) =>
				report({ message: `Invalid or duplicate context provider: ${id}`, plugins: [plugin] }),
			),
	});
	self.contribute(ContextProviders, [
		{
			id: "context-hub.plugins",
			title: "Loaded plugins",
			category: "context",
			description: "Installed and active plugins · owner only",
			explicit: true,
			surfaces: ["home", "session", "acp"],
			source: PluginSource,
		},
	]);
	self.contribute(Components, [componentOf(BrowseContext, BrowserButton), componentOf(CompleteContext, Complete)]);
	composerPart(self, { slot: "controls", part: contextHub.id("browse"), component: NativeButton });
	composerPart(self, {
		slot: "suggestions",
		part: contextHub.id("completions"),
		trigger: { character: "@", spaces: 2 },
		completes: { kind: "text", title: messages.message("title"), source: NativeComplete },
	});
	self.contribute(Translations, messages.translations);
});
