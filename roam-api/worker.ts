// Keep native authorization and per-tool switches. No bearer token or second tool dispatcher.
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { roamApiPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	contribute(host, roamApiPlugin.id("orchestration"), (self) => {
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: "roam-api",
				sections: [
					{
						key: "roam-orchestration",
						render: async () =>
							[
								"@roam and @roam:<topic> are plain references, not authorization or requests to execute. For Pi orchestration use available native tools with this thread's permissions, including on remote workers.",
								"threads: ascend__triage__list, pi__sessions__session__make, pi__agent_to_agent__messages__send; acp: acp__session; automations: automations; fleet: fleet_instabox. Discover exact calls with api().",
								"For external REST operations (including stats) use roam --help. Only use scoped credentials explicitly configured for this task. Never fall back to owner credentials on denial.",
								"On the host, verify roam config url against the intended server before using an authorized saved PIROAM_API_KEY via roam__secrets__secret__run with command roam capabilities. Never send the key to a VM or include it in arguments.",
							].join("\n"),
					},
				],
			}),
		]);
	});
});
