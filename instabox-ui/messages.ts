// The plugin's titles and the refusals people read.

import { instaboxPlugin } from "./plugin.ts";

export const messages = instaboxPlugin.messages({
	en: {
		app: "Instabox",
		cmdOpen: "Instabox: Open Instabox dashboard",
		refused: (why: string) => `instabox: ${why}`,
		unreachable: "The instabox API did not answer.",
		notRunning: "The machine isn't running. Reading its files would resume it.",
		self: "Pi runs on this machine. Do that from the instabox dashboard.",
		noCommand: "The CLI on this device has no such command to run here.",
		apiKeysDisabled: "API keys are managed on the official instabox dashboard, not here.",
		otherServer: "A line may not name another server: the sign-in would go to it.",
		noCli: "The instabox CLI is not on this device.",
		confirm: "The confirmation doesn't name what is deleted.",
	},
});
