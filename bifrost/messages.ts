// User-visible messages for the Bifrost Gateway model provider plugin.

import { bifrostPlugin } from "./plugin.ts";

export const messages = bifrostPlugin.messages({
	en: {
		title: "Bifrost Gateway",
		dashboardTitle: "Bifrost Manager",
		tickConfigure: "Configure gateway",
		apiKeyLabel: "Bifrost API key / Virtual Key",
		catalogFailed: "Could not refresh models from Bifrost gateway",
	},
});
