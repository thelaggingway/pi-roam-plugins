// The stats on the page: the live chip in every session's composer, the breakdown as a side view, the Stats app.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, Components, componentOf, MonitoringIcon } from "@earendil-works/pi-roam/v1/web";
import { composerPart, SessionParts, type SidePartProps, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { type AscendViewProps, AscendViews } from "../ascend/contract.web.ts";
import { Breakdown } from "./breakdown.tsx";
import { Chip, ComposerChip } from "./chip.tsx";
import { StatsApp } from "./contract.ts";
import { StatsChip, StatsPane } from "./contract.web.ts";
import { HistoryApp } from "./history-app.tsx";
import { messages } from "./messages.ts";
import { statsPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(Components, [componentOf(StatsChip, Chip)]);
	composerPart(self, { slot: "footer", part: statsPlugin.id("chip"), component: ComposerChip });
	self.contribute(SessionParts, [
		sidePart({ token: StatsPane, title: messages.message("pane"), icon: MonitoringIcon, component: Pane }),
	]);
	appView(self, { id: StatsApp, title: messages.message("app"), icon: MonitoringIcon, component: StatsPage });
	self.contribute(AscendViews, [
		{
			id: "stats",
			label: "Stats",
			description: "Tokens, speed and spend",
			icon: MonitoringIcon,
			key: "KeyU",
			order: 10,
			primary: true,
			component: StatsView,
		},
	]);
	self.contribute(Translations, messages.translations);
});

function StatsView({ openSession }: AscendViewProps) {
	return <HistoryApp openSession={openSession} />;
}

function Pane({ session, conversation }: SidePartProps<undefined>) {
	return <Breakdown conversation={conversation} session={session} />;
}

/** The app of its own, for a Pi without Ascend. */
function StatsPage() {
	return <HistoryApp />;
}
