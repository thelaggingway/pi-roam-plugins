// Native Pi Roam Commands bundled with `fleet.instabox`.
// Declared ONLY by `fleet-instabox/web.tsx` — absent from Keybindings when `fleet.instabox` is off or uninstalled.

import { CloudIcon, type Command } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { instaboxPlugin } from "./plugin.ts";

export const OpenFleetInstaboxCommand: Command = {
	id: instaboxPlugin.id("open"),
	title: messages.message("cmdOpenFleet"),
	icon: CloudIcon,
	keys: ["alt+b"],
};
