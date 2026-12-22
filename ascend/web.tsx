// Ascend on the page: the app around every view, and the registry other plugins add their views to.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, ViewColumn2Icon } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { Appearance } from "./appearance.tsx";
import { AscendApp } from "./contract.ts";
import { type AscendView, AscendViews } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { ascendRoute, SETTINGS } from "./route.ts";
import { AscendShell } from "./shell.tsx";

/** Ascend's own views' ids: no plugin's view takes one. */
const OWN = new Set(["home", "session", "new", "settings"]);

export default defineFacet((host, self) => {
	host.serve(AscendViews, {
		compose: (table, { report }) => {
			const views = new Map<string, { readonly view: AscendView; readonly plugin: string }>();
			for (const { value, plugin } of table)
				for (const view of value) {
					const taken = views.get(view.id);
					if (taken === undefined && !OWN.has(view.id)) views.set(view.id, { view, plugin });
					else
						report({
							message: `ascend: view "${view.id}" is taken`,
							plugins: [taken?.plugin ?? "yash.ascend", plugin],
						});
				}
			return [...views.values()].map(({ view }) => view).sort((a, b) => a.order - b.order);
		},
	});
	appView(self, {
		id: AscendApp,
		title: messages.message("app"),
		icon: ViewColumn2Icon,
		component: AscendShell,
		route: ascendRoute,
		settingsPiece: SETTINGS,
		chrome: "app",
	});
	preferenceSection(self, {
		name: "appearance",
		title: messages.message("appearance"),
		icon: ViewColumn2Icon,
		component: Appearance,
	});
	self.contribute(Translations, messages.translations);
});
