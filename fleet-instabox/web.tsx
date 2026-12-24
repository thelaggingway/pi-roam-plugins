// Web facet entrypoint for `fleet.instabox`:
// - `thingPage` for `InstaboxMachineKind` (Make form + Lifecycle Settings).
// - `thingPage` for `InstaboxControllerKind` (Fleet Controller Settings).
// - `preferenceSection` under "Your preferences" for owner fleet configuration.
// - `AscendViews` contribution for the single-screen **Fleet** dashboard (`Alt+B`).

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CloudIcon, ComputerIcon, command, thingPage } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { type AscendViewProps, AscendViews } from "../ascend/contract.web.ts";
import { ContextProviders } from "../context-hub/contract.web.ts";
import { OpenFleetInstaboxCommand } from "./commands.web.ts";
import { FleetReferences } from "./context.web.tsx";
import { InstaboxControllerKind, InstaboxMachineKind } from "./contract.ts";
import { InstaboxControllerSection, InstaboxControllerSettings } from "./controller-settings.tsx";
import { FleetDashboard } from "./fleet-dashboard.tsx";
import { InstaboxMachineMake } from "./machine-make.tsx";
import { InstaboxMachineSettings } from "./machine-settings.tsx";
import { messages } from "./messages.ts";

function FleetAscendView(props: AscendViewProps) {
	return <FleetDashboard {...props} />;
}

export default defineFacet((_host, self) => {
	self.contribute(ContextProviders, [
		{
			id: "fleet-instabox.devices",
			title: "InstaBox devices",
			description: "Reference registered fleet machines without connecting.",
			category: "development",
			surfaces: ["home", "session", "acp"],
			inline: true,
			localQuery: true,
			source: FleetReferences,
		},
	]);
	command(self, OpenFleetInstaboxCommand);
	thingPage(self, InstaboxMachineKind, {
		title: messages.message("machineTitle"),
		icon: ComputerIcon,
		views: [],
		configuration: true,
		make: { component: InstaboxMachineMake },
		settings: { component: InstaboxMachineSettings },
	});

	thingPage(self, InstaboxControllerKind, {
		title: messages.message("controllerTitle"),
		icon: CloudIcon,
		views: [],
		configuration: true,
		settings: { component: InstaboxControllerSettings },
	});

	preferenceSection(self, {
		name: "instabox-fleet",
		title: messages.message("preferencesTitle"),
		icon: CloudIcon,
		component: InstaboxControllerSection,
	});

	self.contribute(AscendViews, [
		{
			id: "fleet",
			label: "Fleet",
			description: "Managed InstaBox VMs, linked threads, base snapshot & lifecycle",
			icon: CloudIcon,
			key: "KeyB",
			command: OpenFleetInstaboxCommand,
			order: 16,
			usesThreads: true,
			component: FleetAscendView,
		},
	]);

	self.contribute(Translations, messages.translations);
});
