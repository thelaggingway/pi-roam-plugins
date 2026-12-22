// What another plugin's page may draw of the stats: the summary chip, which opens the context breakdown.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";

const statsWeb = plugin("yash.stats");

/** What the chip takes: the session, and the conversation shown (left out: the session's main one). */
export type StatsChipProps = { readonly session: SessionId; readonly conversation?: string | undefined };

/** A session's context, speed and cost in one chip; a press opens the breakdown drawer. */
export const StatsChip = statsWeb.component<StatsChipProps>("chip");

/** The breakdown as a side view of a session. */
export const StatsPane = statsWeb.sidePart<undefined>("breakdown");
