// Native Pi Roam Commands bundled with `ascend`.
// Editable by every user in Settings → Keybindings or `keybindings.json`, and removed automatically when `ascend` is off.

import {
	AddIcon,
	BoltIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	CloseIcon,
	type Command,
	HomeIcon,
	MenuIcon,
	OpenInFullIcon,
	SearchIcon,
	SettingsIcon,
} from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { ascendPlugin } from "./plugin.ts";

export const OpenHomeCommand: Command = {
	id: ascendPlugin.id("open-home"),
	title: messages.message("cmdOpenHome"),
	icon: HomeIcon,
	keys: ["alt+h"],
};

export const NewSessionCommand: Command = {
	id: ascendPlugin.id("new-session"),
	title: messages.message("cmdNewSession"),
	icon: AddIcon,
	keys: ["alt+n"],
};

export const ToggleSidebarCommand: Command = {
	id: ascendPlugin.id("toggle-sidebar"),
	title: messages.message("cmdToggleSidebar"),
	icon: MenuIcon,
	keys: ["alt+shift+b"],
};

export const ToggleZenCommand: Command = {
	id: ascendPlugin.id("toggle-zen"),
	title: messages.message("cmdToggleZen"),
	icon: OpenInFullIcon,
	keys: ["alt+z"],
};

export const CloseTabCommand: Command = {
	id: ascendPlugin.id("close-tab"),
	title: messages.message("cmdCloseTab"),
	icon: CloseIcon,
	keys: ["alt+w"],
};

export const PrevTabCommand: Command = {
	id: ascendPlugin.id("prev-tab"),
	title: messages.message("cmdPrevTab"),
	icon: ChevronLeftIcon,
	keys: ["alt+["],
};

export const NextTabCommand: Command = {
	id: ascendPlugin.id("next-tab"),
	title: messages.message("cmdNextTab"),
	icon: ChevronRightIcon,
	keys: ["alt+]"],
};

export const FocusSearchCommand: Command = {
	id: ascendPlugin.id("focus-search"),
	title: messages.message("cmdFocusSearch"),
	icon: SearchIcon,
	keys: ["alt+/"],
};

export const OpenSettingsCommand: Command = {
	id: ascendPlugin.id("open-settings"),
	title: messages.message("cmdOpenSettings"),
	icon: SettingsIcon,
	keys: ["alt+,"],
};

export const CommandPaletteCommand: Command = {
	id: ascendPlugin.id("command-palette"),
	title: messages.message("cmdCommandPalette"),
	icon: SearchIcon,
	keys: ["alt+k"],
};

export const NextWaitingCommand: Command = {
	id: ascendPlugin.id("next-waiting"),
	title: messages.message("cmdNextWaiting"),
	icon: BoltIcon,
	keys: ["alt+j"],
};

export const ASCEND_COMMANDS: readonly Command[] = [
	OpenHomeCommand,
	NewSessionCommand,
	ToggleSidebarCommand,
	ToggleZenCommand,
	CloseTabCommand,
	PrevTabCommand,
	NextTabCommand,
	FocusSearchCommand,
	OpenSettingsCommand,
	CommandPaletteCommand,
	NextWaitingCommand,
];
