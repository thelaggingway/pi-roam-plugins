// Native Pi Roam Commands bundled with `feed`.
// Present only when `feed` is installed and enabled.

import { ChevronLeftIcon, ChevronRightIcon, type Command, ViewAgendaIcon } from "@earendil-works/pi-roam/v1/web";
import { feedPlugin } from "./plugin.ts";

export const feedMessages = feedPlugin.messages({
	en: {
		cmdOpen: "Feed: Open triage feed",
		cmdNext: "Feed: Next card",
		cmdPrev: "Feed: Previous card",
	},
});

export const OpenFeedCommand: Command = {
	id: feedPlugin.id("open"),
	title: feedMessages.message("cmdOpen"),
	icon: ViewAgendaIcon,
	keys: ["alt+f"],
};

export const NextFeedCardCommand: Command = {
	id: feedPlugin.id("next"),
	title: feedMessages.message("cmdNext"),
	icon: ChevronRightIcon,
	keys: ["alt+right"],
};

export const PrevFeedCardCommand: Command = {
	id: feedPlugin.id("prev"),
	title: feedMessages.message("cmdPrev"),
	icon: ChevronLeftIcon,
	keys: ["alt+left"],
};
