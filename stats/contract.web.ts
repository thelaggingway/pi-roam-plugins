// What another plugin's page may draw of the stats: the summary chip, which opens the context breakdown.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { plugin, useComponent } from "@earendil-works/pi-roam/v1/web";

import { createElement, type ReactNode } from "react";

const statsWeb = plugin("stats");

/** What the chip takes: the session, and the conversation shown (left out: the session's main one). */
export type StatsChipProps = { readonly session: SessionId; readonly conversation?: string | undefined };

/** A session’s context ring. Press for speed, cost and compaction controls. */
export const StatsChip = statsWeb.component<StatsChipProps>("chip");

/** The breakdown as a side view of a session. */
export const StatsPane = statsWeb.sidePart<undefined>("breakdown");

/** Optional wrapper for hosts of Pi's transcript. With Stats disabled the host renders unchanged. */
export type ScopeProps = StatsChipProps & { readonly children: ReactNode };
export const StatsScope = statsWeb.component<ScopeProps>("scope");
export function MeasuredSession(props: ScopeProps) {
	const Scope = useComponent(StatsScope);
	return Scope === undefined ? props.children : createElement(Scope, props);
}
