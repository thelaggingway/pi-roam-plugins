// Optional Council view of Ascend (`"default": "off"`), with its own bundled native Pi Roam Command (`alt+o`).

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { type Command, command, ForumIcon } from "@earendil-works/pi-roam/v1/web";
import { AscendViews } from "../ascend/contract.web.ts";
import { Council } from "./council.tsx";
import { councilPlugin } from "./plugin.ts";

const councilMessages = councilPlugin.messages({
	en: { cmdOpen: "Council: Open Council" },
});

const OpenCouncilCommand: Command = {
	id: councilPlugin.id("open"),
	title: councilMessages.message("cmdOpen"),
	icon: ForumIcon,
	keys: ["alt+o"],
};

export default defineFacet((_host, self) => {
	command(self, OpenCouncilCommand);
	self.contribute(AscendViews, [
		{
			id: "council",
			label: "Council",
			description: "Read-only advisors debate before the chair decides",
			icon: ForumIcon,
			key: "KeyO",
			command: OpenCouncilCommand,
			order: 4,
			component: Council,
		},
	]);
	self.contribute(Translations, councilMessages.translations);
});
