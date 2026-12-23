// Native Pi Roam Commands bundled with `acp`.
// Declared ONLY by `acp/web.tsx` — absent from Keybindings when `acp` is off or uninstalled.

import { type Command, SmartToyIcon } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { acpPlugin } from "./plugin.ts";

export const NewAcpSessionCommand: Command = {
	id: acpPlugin.id("new-session"),
	title: messages.message("cmdNewSession"),
	icon: SmartToyIcon,
	keys: ["alt+g"],
};
