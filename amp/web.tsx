// Amp on the page: an app of its own, and a view of Ascend.

import { BoltIcon } from "@earendil-works/pi-roam/v1/web";
import { CONNECTION } from "../shared/service/route.ts";
import { servicePage } from "../shared/service/web.tsx";
import { ampNames } from "./contract.ts";
import { AmpThreads } from "./threads.tsx";

export default servicePage({
	names: ampNames,
	views: [["threads", "Threads"], CONNECTION],
	draw: (_view, service) => <AmpThreads service={service} />,
	ascend: {
		id: "amp",
		label: "Amp Threads",
		description: "Your threads from Amp, live",
		icon: BoltIcon,
		hue: "light-dark(#c2410c, #fb923c)",
		key: "KeyA",
		order: 20,
	},
});
