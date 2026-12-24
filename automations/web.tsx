// Web facet for `automations`: registers Ascend view (`Views -> Automations`, `Alt+S`) + standalone appView.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, type Command, command, HistoryIcon } from "@earendil-works/pi-roam/v1/web";
import { type AscendViewProps, AscendViews } from "../ascend/contract.web.ts";
import { ContextProviders } from "../context-hub/contract.web.ts";
import { AutomationReferences } from "./context.web.tsx";
import { AutomationsApp } from "./contract.ts";
import { AutomationsDashboard } from "./dashboard.tsx";
import { messages } from "./messages.ts";
import { automationsPlugin } from "./plugin.ts";

const OpenAutomationsCommand: Command = {
	id: automationsPlugin.id("open"),
	title: messages.message("cmdOpen"),
	icon: HistoryIcon,
	keys: ["alt+s"],
};

export default defineFacet((_host, self) => {
	self.contribute(ContextProviders, [
		{
			id: "automations.tasks",
			title: "Automations",
			description: "Review scheduled tasks and insert references without running them.",
			category: "workflows",
			surfaces: ["home", "session", "acp"],
			explicit: true,
			source: AutomationReferences,
		},
	]);
	command(self, OpenAutomationsCommand);
	appView(self, {
		id: AutomationsApp,
		title: messages.message("appTitle"),
		icon: HistoryIcon,
		component: StandaloneAutomations,
	});
	self.contribute(AscendViews, [
		{
			id: "automations",
			label: "Automations",
			description: "24/7 scheduled tasks (Sydney & IST)",
			icon: HistoryIcon,
			key: "KeyS",
			command: OpenAutomationsCommand,
			order: 15,
			component: AscendAutomationsView,
		},
	]);
	self.contribute(Translations, messages.translations);
});

function AscendAutomationsView({ openSession }: AscendViewProps) {
	return <AutomationsDashboard openSession={openSession} />;
}

function StandaloneAutomations() {
	return <AutomationsDashboard />;
}
