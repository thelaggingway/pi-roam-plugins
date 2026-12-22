// Feed as a view of Ascend.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { ViewAgendaIcon } from "@earendil-works/pi-roam/v1/web";
import { AscendViews } from "../ascend/contract.web.ts";
import { Feed } from "./feed.tsx";

export default defineFacet((_host, self) => {
	self.contribute(AscendViews, [
		{
			id: "feed",
			label: "Feed",
			description: "One session at a time, what needs you first",
			icon: ViewAgendaIcon,
			key: "KeyF",
			order: 1,
			primary: true,
			component: Feed,
		},
	]);
});
