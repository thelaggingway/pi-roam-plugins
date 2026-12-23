// Swarm as a view of Ascend (enabled by default; accessible in Views switcher or Alt+T).

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { GroupIcon } from "@earendil-works/pi-roam/v1/web";
import { AscendViews } from "../ascend/contract.web.ts";
import { Swarm } from "./swarm.tsx";

export default defineFacet((_host, self) => {
	self.contribute(AscendViews, [
		{
			id: "swarm",
			label: "Swarm",
			description: "One Lead orchestrator with granular parallel workers",
			icon: GroupIcon,
			key: "KeyT",
			order: 3,
			primary: true,
			component: Swarm,
		},
	]);
});
