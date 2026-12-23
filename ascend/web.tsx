// Ascend on the page: the app around every view, and the registry other plugins add their views to.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, command, ForumIcon, PublicIcon, ViewColumn2Icon } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { Appearance } from "./appearance.tsx";
import { BtwSidePane } from "./btw-pane.tsx";
import { ASCEND_COMMANDS } from "./commands.web.ts";
import { AscendApp } from "./contract.ts";
import { type AscendView, AscendViews, BtwPane, PreviewPane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { PreviewSidePane } from "./preview-pane.tsx";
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
							plugins: [taken?.plugin ?? "ascend", plugin],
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
	self.contribute(SessionParts, [
		sidePart({
			token: BtwPane,
			title: messages.message("btw"),
			icon: ForumIcon,
			component: BtwSidePane,
			keepMounted: true,
		}),
		sidePart({
			token: PreviewPane,
			title: messages.message("preview"),
			icon: PublicIcon,
			component: PreviewSidePane,
		}),
	]);
	for (const cmd of ASCEND_COMMANDS) command(self, cmd);
	self.contribute(Translations, messages.translations);
});
