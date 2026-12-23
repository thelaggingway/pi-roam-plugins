// A service plugin's page: its app, its view in Ascend, its key's look among Pi's things.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	type AppProps,
	appView,
	type Command,
	command,
	KeyIcon,
	thingPage,
	useHostedRoute,
} from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import { type AscendView, type AscendViewProps, AscendViews } from "../../ascend/contract.web.ts";
import type { ServiceNames } from "./contract.ts";
import { type Spot, serviceRoute, type Views } from "./route.ts";
import { type HeldService, ServiceConnectionSettings, ServiceView } from "./view.tsx";

function altBindingFromCode(code: string | undefined): string | undefined {
	const match = /^Key([A-Z])$/.exec(code ?? "");
	return match === null ? undefined : `alt+${match[1]!.toLowerCase()}`;
}

export function servicePage({
	names,
	views,
	draw,
	ascend,
}: {
	readonly names: ServiceNames;
	readonly views: Views;
	readonly draw: (view: string, service: HeldService) => ReactNode;
	readonly ascend: Omit<AscendView, "component">;
}) {
	const shape = serviceRoute(views);
	const defaultKey = altBindingFromCode(ascend.key);
	const openCmd: Command = {
		id: names.plugin.id("open"),
		title: names.messages.message("cmdOpen"),
		icon: ascend.icon,
		...(defaultKey !== undefined ? { keys: [defaultKey] } : {}),
	};
	const Page = ({ route }: AppProps<Spot>) => <ServiceView draw={draw} names={names} route={route} views={views} />;
	const InAscend = ({ piece, onPiece }: AscendViewProps) => (
		<ServiceView
			draw={draw}
			names={names}
			route={useHostedRoute(shape, piece, onPiece)}
			titled={false}
			views={views}
		/>
	);
	return defineFacet((_host, self) => {
		command(self, openCmd);
		appView(self, {
			id: names.App,
			title: names.messages.message("app"),
			icon: ascend.icon,
			component: Page,
			route: shape,
		});
		self.contribute(AscendViews, [{ ...ascend, command: openCmd, component: InAscend }]);
		const KeySettings = () => <ServiceConnectionSettings names={names} />;
		thingPage(self, names.KeyKind, {
			title: names.messages.message("kind"),
			icon: KeyIcon,
			views: [],
			settings: { component: KeySettings },
		});
		self.contribute(Translations, names.messages.translations);
	});
}
