// Capy's names, and the paths Pi's server sends for the page.

import { serviceNames } from "../shared/service/contract.ts";
import type { ServicePaths } from "../shared/service/service.ts";
import { capyPlugin } from "./plugin.ts";

export const capyNames = serviceNames(capyPlugin, "Capy");

export const capyService: ServicePaths = {
	title: "Capy",
	base: "https://api.capy.ai/api/v1",
	reads: [
		["projects"],
		["folders"],
		["folders", "*", "threads"],
		["threads"],
		["threads", "*", "messages"],
		["captains"],
		["usage"],
		["usage", "balance"],
	],
	writes: [
		["threads", "*", "message"],
		["threads", "*", "interrupt"],
	],
	streams: [["threads", "*", "stream"]],
	follows: [],
};
