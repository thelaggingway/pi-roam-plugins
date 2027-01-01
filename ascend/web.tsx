// Ascend on the page: the app around every view, and the registry other plugins add their views to.

import { Button } from "@earendil-works/elanor-react";
import { defineFacet, type ThingId, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AutoAwesomeIcon,
	appView,
	command,
	ForumIcon,
	homePath,
	navigate,
	PublicIcon,
	useLinks,
	ViewColumn2Icon,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { type HomeTileProps, homePart, type PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect } from "react";
import { ContextProviders } from "../context-hub/contract.web.ts";
import { Appearance } from "./appearance.tsx";
import { BtwSidePane } from "./btw-pane.tsx";
import { ASCEND_COMMANDS } from "./commands.web.ts";
import { Devices, LinkedPulls, Projects, SessionReferences } from "./context.tsx";
import { AscendApp } from "./contract.ts";
import { type AscendView, AscendViews, BtwPane, PreviewPane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { ascendPlugin } from "./plugin.ts";
import { PreviewSidePane } from "./preview-pane.tsx";
import { ascendRoute, SETTINGS } from "./route.ts";
import { AscendShell } from "./shell.tsx";
import { SmartPreferences } from "./smart-settings.tsx";

/** Ascend's own views' ids: no plugin's view takes one. */
const OWN = new Set(["home", "session", "new", "settings"]);

export default defineFacet((host, self) => {
	self.contribute(ContextProviders, [
		{
			id: "ascend.sessions",
			title: "Sessions",
			description: "Named Pi sessions across accessible projects",
			category: "context",
			surfaces: ["home", "session", "acp"],
			inline: true,
			localQuery: true,
			source: SessionReferences,
		},
		{
			id: "ascend.projects",
			title: "Projects",
			description: "Accessible coding projects",
			category: "development",
			surfaces: ["home", "session", "acp"],
			inline: true,
			localQuery: true,
			source: Projects,
		},
		{
			id: "ascend.devices",
			title: "Devices",
			description: "Available machines in this workspace",
			category: "development",
			surfaces: ["home", "session", "acp"],
			inline: true,
			source: Devices,
		},
		{
			id: "ascend.linked-pulls",
			title: "Pull requests & repositories",
			description: "GitHub links recorded in this session",
			category: "development",
			surfaces: ["session"],
			inline: true,
			source: LinkedPulls,
		},
	]);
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
	homePart(self, { slot: "tile", part: ascendPlugin.id("launch"), component: AscendTile });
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
	preferenceSection(self, {
		name: "smart",
		title: messages.message("smartTitles"),
		icon: AutoAwesomeIcon,
		component: SmartPreferences,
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
	self.contribute(CodingRailSections, [
		{
			part: "ascend.switch",
			slot: "header",
			order: 5,
			component: AscendRailButton,
		},
	]);
	self.contribute(Translations, messages.translations);
});

const UUID = /^[0-9a-f-]{36}$/;

/** 1-click return to Ascend from stock Pi Roam's sidebar rail, preserving any open session. */
function AscendRailButton() {
	const links = useLinks();
	return (
		<Button
			data-coding-ascend-switch=""
			iconStart={<ViewColumn2Icon />}
			onClick={() => {
				// Pi's app on an Android home screen has `/pwa` in front of every address.
				const path = window.location.pathname.replace(/^\/pwa(?=\/|$)/, "");
				const segments = path.split("/").filter(Boolean);
				const wIdx = segments.indexOf("w");
				const tIdx = segments.indexOf("t");
				const wsSeg = wIdx >= 0 ? segments[wIdx + 1] : undefined;
				const thingSeg = tIdx >= 0 ? segments[tIdx + 1] : undefined;
				if (wsSeg !== undefined && UUID.test(wsSeg) && thingSeg !== undefined && UUID.test(thingSeg)) {
					links.open(
						{ kind: "thing", workspace: wsSeg as WorkspaceId, thing: thingSeg as ThingId },
						{ kind: "app", app: AscendApp },
					);
					return;
				}
				const last = segments[0] === "w" ? segments.at(-1) : undefined;
				if (last !== undefined && UUID.test(last)) {
					links.open({ kind: "workspace", workspace: last as WorkspaceId }, { kind: "app", app: AscendApp });
					return;
				}
				navigate(homePath([], AscendApp));
			}}
			hierarchy="tertiary"
		>
			Ascend
		</Button>
	);
}

const peak: PixelGlyph = {
	columns: 9,
	cells: [
		[4, 0, "coral"],
		[3, 1, "coral"],
		[2, 2, "yellow"],
		[1, 3, "yellow"],
		[0, 4, "yellow"],
		[1, 5, "cyan"],
		[2, 6, "cyan"],
		[3, 7, "blue"],
		[4, 8, "blue"],
		[4, 3, "blue"],
		[3, 4, "cyan"],
		[4, 5, "blue"],
	],
};
function AscendTile({ onTile }: HomeTileProps) {
	useLayoutEffect(() => onTile({ title: "Ascend", glyph: peak, path: homePath([], AscendApp) }), [onTile]);
	return null;
}
