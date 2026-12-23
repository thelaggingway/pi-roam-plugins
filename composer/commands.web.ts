// Native Pi Roam Commands bundled with `composer` (standalone — works in Ascend and stock Pi Roam).

import { BoltIcon, type Command } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { composerPlugin } from "./plugin.ts";

export const OpenModelPickerCommand: Command = {
	id: composerPlugin.id("open-picker"),
	title: messages.message("cmdOpenPicker"),
	icon: BoltIcon,
	keys: ["alt+m"],
};
