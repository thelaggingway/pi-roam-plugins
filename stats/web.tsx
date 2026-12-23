// The stats on the page: the live chip in every session's composer, the breakdown as a side view, the Stats app.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	appView,
	type Command,
	Components,
	CompressIcon,
	command,
	componentOf,
	MonitoringIcon,
} from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import {
	AnswerFoot,
	type AnswerFootProps,
	composerPart,
	SessionParts,
	type SidePartProps,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type AscendViewProps, AscendViews } from "../ascend/contract.web.ts";
import { ResponseScope, useAnswerTiming } from "./answer.ts";
import { Breakdown } from "./breakdown.tsx";
import { Chip, ComposerChip } from "./chip.tsx";
import { CompactionDefaultsSection } from "./compaction-settings.tsx";
import { StatsApp } from "./contract.ts";
import { StatsChip, StatsPane, StatsScope } from "./contract.web.ts";
import { HistoryApp } from "./history-app.tsx";
import { messages } from "./messages.ts";
import { statsPlugin } from "./plugin.ts";
import styles from "./stats.module.css";

const OpenStatsCommand: Command = {
	id: statsPlugin.id("open"),
	title: messages.message("cmdOpen"),
	icon: MonitoringIcon,
	keys: ["alt+u"],
};

export default defineFacet((_host, self) => {
	command(self, OpenStatsCommand);
	self.contribute(Components, [
		componentOf(StatsChip, Chip),
		componentOf(StatsScope, ResponseScope),
		componentOf(AnswerFoot, TimedAnswer, { replaces: true }),
	]);
	composerPart(self, { slot: "footer", part: statsPlugin.id("chip"), component: ComposerChip });
	self.contribute(SessionParts, [
		sidePart({ token: StatsPane, title: messages.message("pane"), icon: MonitoringIcon, component: Pane }),
	]);
	appView(self, { id: StatsApp, title: messages.message("app"), icon: MonitoringIcon, component: StatsPage });
	preferenceSection(self, {
		name: "compaction",
		title: messages.message("compaction"),
		icon: CompressIcon,
		component: CompactionDefaultsSection,
	});
	self.contribute(AscendViews, [
		{
			id: "stats",
			label: "Stats",
			description: "Tokens, speed and spend",
			icon: MonitoringIcon,
			key: "KeyU",
			command: OpenStatsCommand,
			order: 10,
			component: StatsView,
		},
	]);
	self.contribute(Translations, messages.translations);
});

function StatsView({ openSession, prepareSession }: AscendViewProps) {
	return <HistoryApp openSession={openSession} prepareSession={prepareSession} />;
}

function Pane({ session, conversation }: SidePartProps<undefined>) {
	return <Breakdown conversation={conversation} session={session} />;
}

/** The app of its own, for a Pi without Ascend. */
function StatsPage() {
	return <HistoryApp />;
}

function TimedAnswer(props: AnswerFootProps) {
	const { BuiltIn, time, timeNode } = props;
	const timing = useAnswerTiming(time?.dateTime);
	if (!timing || !timeNode) return <BuiltIn {...props} />;
	return (
		<BuiltIn
			{...props}
			timeNode={
				<>
					{timeNode}
					<span className={styles.answerTiming} data-stats-answer="">
						· {timing}
					</span>
				</>
			}
		/>
	);
}
