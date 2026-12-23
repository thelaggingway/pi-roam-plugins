// The Instabox app on the page.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, type Command, ComputerIcon, command, useHostedRoute } from "@earendil-works/pi-roam/v1/web";
import { type AscendViewProps, AscendViews } from "../ascend/contract.web.ts";
import { InstaboxAppView } from "./app.tsx";
import { InstaboxApp } from "./contract.ts";
import { messages } from "./messages.ts";
import { instaboxPlugin } from "./plugin.ts";
import { instaboxRoute } from "./route.ts";

const OpenInstaboxCommand: Command = {
	id: instaboxPlugin.id("open"),
	title: messages.message("cmdOpen"),
	icon: ComputerIcon,
	keys: ["alt+i"],
};

export default defineFacet((_host, self) => {
	command(self, OpenInstaboxCommand);
	appView(self, {
		id: InstaboxApp,
		title: messages.message("app"),
		icon: ComputerIcon,
		component: InstaboxAppView,
		route: instaboxRoute,
	});
	self.contribute(AscendViews, [
		{
			id: "instabox",
			label: "Instabox",
			description: "Machines, secrets, snapshots and cost",
			icon: ComputerIcon,
			hue: "light-dark(#0b7a75, #4fd1c5)",
			key: "KeyI",
			command: OpenInstaboxCommand,
			order: 50,
			component: InstaboxView,
		},
	]);
	self.contribute(Translations, messages.translations);
});

function InstaboxView({ piece, onPiece }: AscendViewProps) {
	const route = useHostedRoute(instaboxRoute, piece, onPiece);
	return <InstaboxAppView route={route} titled={false} />;
}
