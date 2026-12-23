// Swarm as a view of Ascend, with its own bundled native Pi Roam Command (`alt+t`).

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { type Command, command, GroupIcon } from "@earendil-works/pi-roam/v1/web";
import { AscendViews } from "../ascend/contract.web.ts";
import { swarmPlugin } from "./plugin.ts";
import { Swarm } from "./swarm.tsx";

const swarmMessages = swarmPlugin.messages({
	en: { cmdOpen: "Swarm: Open Swarm" },
});

const OpenSwarmCommand: Command = {
	id: swarmPlugin.id("open"),
	title: swarmMessages.message("cmdOpen"),
	icon: GroupIcon,
	keys: ["alt+t"],
};

export default defineFacet((_host, self) => {
	command(self, OpenSwarmCommand);
	self.contribute(AscendViews, [
		{
			id: "swarm",
			label: "Swarm",
			description: "One Lead orchestrator with granular parallel workers",
			icon: GroupIcon,
			key: "KeyT",
			command: OpenSwarmCommand,
			order: 3,
			primary: true,
			component: Swarm,
		},
	]);
	self.contribute(Translations, swarmMessages.translations);
});
