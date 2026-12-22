// Web facet entrypoint for `fleet.instabox`:
// - `thingPage` for `InstaboxMachineKind` (Make form + Lifecycle Settings).
// - `thingPage` for `InstaboxControllerKind` (Fleet Controller Settings).
// - `preferenceSection` under "Your preferences" for owner fleet configuration.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CloudIcon, ComputerIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { InstaboxControllerKind, InstaboxMachineKind } from "./contract.ts";
import { InstaboxControllerSection, InstaboxControllerSettings } from "./controller-settings.tsx";
import { InstaboxMachineMake } from "./machine-make.tsx";
import { InstaboxMachineSettings } from "./machine-settings.tsx";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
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

	self.contribute(Translations, messages.translations);
});
