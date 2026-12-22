// Amp's names, and the paths Pi's server sends for the page.

import { serviceNames } from "../shared/service/contract.ts";
import type { ServicePaths } from "../shared/service/service.ts";
import { ampPlugin } from "./plugin.ts";

export const ampNames = serviceNames(ampPlugin, "Amp");

export const ampService: ServicePaths = {
	title: "Amp",
	base: "https://ampcode.com/api/v2",
	reads: [
		["user", "threads"],
		["threads", "*", "messages"],
		["threads", "*", "usage"],
	],
	writes: [["threads", "*", "messages"]],
	streams: [],
	follows: [["threads", "*", "messages"]],
};
