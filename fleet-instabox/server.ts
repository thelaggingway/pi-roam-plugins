// Server facet entrypoint for `fleet.instabox`.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { MachineHosts } from "@earendil-works/pi-roam/v1/server/environments";
import { InstaboxAccess, serveAccess } from "./access.ts";
import { serveAgentFleet } from "./agent-fleet.server.ts";
import { instaboxConnector } from "./connector.ts";
import { serveInstaboxThings } from "./machine-thing.ts";
import { instaboxPlugin } from "./plugin.ts";
import { serveStore } from "./store.ts";
import { serveTargets } from "./targets.ts";

export default defineFacet((host) => {
	serveStore(host);
	serveAccess(host);
	serveInstaboxThings(host);
	serveTargets(host);
	serveAgentFleet(host);
	contribute(host, instaboxPlugin.id("connector"), (self) => {
		self.contribute(MachineHosts, instaboxConnector(self.get(InstaboxAccess, {})));
	});
});
