// Optional Council view of Ascend (`"default": "off"`, toggle live in Settings → Plugins).

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { ForumIcon } from "@earendil-works/pi-roam/v1/web";
import { AscendViews } from "../ascend/contract.web.ts";
import { Council } from "./council.tsx";

export default defineFacet((_host, self) => {
	self.contribute(AscendViews, [
		{
			id: "council",
			label: "Council",
			description: "Read-only advisors debate before the chair decides",
			icon: ForumIcon,
			key: "KeyO",
			order: 4,
			component: Council,
		},
	]);
});
