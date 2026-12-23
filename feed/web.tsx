// Feed as a view of Ascend, with its own bundled native Pi Roam Commands.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command, ViewAgendaIcon } from "@earendil-works/pi-roam/v1/web";
import { AscendViews } from "../ascend/contract.web.ts";
import { feedMessages, NextFeedCardCommand, OpenFeedCommand, PrevFeedCardCommand } from "./commands.web.ts";
import { Feed } from "./feed.tsx";

export default defineFacet((_host, self) => {
	command(self, OpenFeedCommand);
	command(self, NextFeedCardCommand);
	command(self, PrevFeedCardCommand);
	self.contribute(AscendViews, [
		{
			id: "feed",
			label: "Feed",
			description: "One session at a time, what needs you first",
			icon: ViewAgendaIcon,
			key: "KeyF",
			command: OpenFeedCommand,
			order: 1,
			primary: true,
			usesThreads: true,
			component: Feed,
		},
	]);
	self.contribute(Translations, feedMessages.translations);
});
