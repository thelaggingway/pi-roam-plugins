// The plugin's titles, as data the page's registries take.

import { statsPlugin } from "./plugin.ts";

export const messages = statsPlugin.messages({
	en: { app: "Stats", pane: "Context breakdown", cmdOpen: "Stats: Open usage & cost stats" },
});
