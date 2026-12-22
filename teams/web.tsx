// Teams as a view of Ascend.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { GroupIcon } from "@earendil-works/pi-roam/v1/web";
import { AscendViews } from "../ascend/contract.web.ts";
import { Teams } from "./teams.tsx";

export default defineFacet((_host, self) => {
	self.contribute(AscendViews, [
		{
			id: "teams",
			label: "Teams",
			description: "A council to decide, a swarm to get it done",
			icon: GroupIcon,
			key: "KeyT",
			order: 3,
			primary: true,
			component: Teams,
		},
	]);
});
