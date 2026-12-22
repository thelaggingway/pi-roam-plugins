// Capy on the page: an app of its own, and a view of Ascend.

import { AutoAwesomeIcon } from "@earendil-works/pi-roam/v1/web";
import { CONNECTION } from "../shared/service/route.ts";
import { servicePage } from "../shared/service/web.tsx";
import { capyNames } from "./contract.ts";
import { CapyCaptain, CapyFolders, CapyNeedsYou, CapyUsage } from "./views.tsx";

export default servicePage({
	names: capyNames,
	views: [
		["folders", "Folders"],
		["needs-you", "Needs you"],
		["captain", "Captain chat"],
		["usage", "Usage"],
		CONNECTION,
	],
	draw: (view, service) => {
		switch (view) {
			case "needs-you":
				return <CapyNeedsYou service={service} />;
			case "captain":
				return <CapyCaptain service={service} />;
			case "usage":
				return <CapyUsage service={service} />;
			default:
				return <CapyFolders service={service} />;
		}
	},
	ascend: {
		id: "capy",
		label: "Capy",
		description: "Folders, captains and what needs you",
		icon: AutoAwesomeIcon,
		hue: "light-dark(#047857, #34d399)",
		key: "KeyY",
		order: 30,
	},
});
