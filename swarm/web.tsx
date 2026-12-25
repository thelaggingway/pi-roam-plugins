// Swarm as a view of Ascend, with its own bundled native Pi Roam Command (`alt+t`).

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { type Command, command, GroupIcon } from "@earendil-works/pi-roam/v1/web";
import { AscendViews } from "../ascend/contract.web.ts";
import { ContextProviders } from "../context-hub/contract.web.ts";
import { SwarmReferences, WorkerReferences } from "./context.web.tsx";
import { swarmPlugin } from "./plugin.ts";
import { GroupedWorkers, SwarmView } from "./spaces.tsx";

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
	self.contribute(ContextProviders, [
		{
			id: "swarm.delegation",
			title: "Swarm delegation",
			description: "Plan roles and review existing swarms.",
			category: "workflows",
			surfaces: ["home", "session", "acp"],
			explicit: true,
			source: SwarmReferences,
		},
		{
			id: "swarm.agents",
			title: "Session agents",
			description: "Review workers in this session and draft follow-ups.",
			category: "workflows",
			surfaces: ["session"],
			explicit: true,
			source: WorkerReferences,
		},
	]);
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
			component: SwarmView,
			groupedThreads: GroupedWorkers,
		},
	]);
	self.contribute(Translations, swarmMessages.translations);
});
