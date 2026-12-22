// Canvas as a view of Ascend.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { LanIcon } from "@earendil-works/pi-roam/v1/web";
import { AscendViews } from "../ascend/contract.web.ts";
import { Canvas } from "./board.tsx";

export default defineFacet((_host, self) => {
	self.contribute(AscendViews, [
		{
			id: "canvas",
			label: "Canvas",
			description: "Every session and its subagents on one board",
			icon: LanIcon,
			key: "KeyC",
			order: 2,
			primary: true,
			component: Canvas,
		},
	]);
});
