// What other plugins use of Ascend: the registry of its views. A plugin adds its view once, here, and it stands in the
// sidebar, the icon rails, the Views directory, the phone's bar and the keyboard shortcuts.

import type { SessionId, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type Command, type OnPiece, plugin } from "@earendil-works/pi-roam/v1/web";
import type { ComponentType, ReactNode } from "react";
import type { Session, Sessions } from "../shared/sessions/sessions.ts";
import type { Agent } from "./agents.tsx";
import type { Filter } from "./tree.ts";
import type { TriageDesk } from "./use-triage.ts";

/** The shell owns filtering and pagination. Rows are direct Pi matches, without contextual parents. */
export type Threads = {
	readonly sessions: Sessions;
	readonly rows: readonly Session[];
	readonly filter: Filter;
	readonly setFilter: (filter: Filter) => void;
	readonly now: number;
	readonly triage: Pick<TriageDesk, "of" | "set" | "error">;
	readonly agents: ReadonlyMap<string, Agent>;
	readonly controls: ReactNode;
	/** ACP and archived entries open or restore through the same actions as the rail. */
	readonly other: ReactNode;
};

const ascendWeb = plugin("ascend");

// Separate defaults for live sections and the tucked-away Settled and Archived buckets.
export const SectionOpen = ascendWeb.pageSlot<boolean>("section-open", { initial: true });
export const BucketOpen = ascendWeb.pageSlot<boolean>("bucket-open", { initial: false });

/** What a view gets: its piece of the address, how it changes it, and the way to a session without leaving Ascend. */
export type AscendViewProps = {
	readonly threads?: Threads;
	readonly piece: readonly string[];
	readonly onPiece: OnPiece;
	/** Warm a known destination on primary press. The host resolves the latest main conversation. */
	readonly prepareSession?: (session: SessionId) => void;
	readonly openSession: (session: SessionId) => void;
	readonly openAcp?: (thing: ThingId, workspace: WorkspaceId) => void;
};

export type AscendView = {
	/** Its segment of the address: `stats`, `capy`. */
	readonly id: string;
	readonly label: string;
	readonly description: string;
	readonly icon: ComponentType;
	/** Its icon's own hue; the shown view's is always the accent. */
	readonly hue?: string;
	/** Legacy physical code hint (optional when `command` is provided). */
	readonly key?: string;
	/** Native Pi Roam `Command` declared by this view's own plugin (`command(self, ...)`). */
	readonly command?: Command;
	readonly order: number;
	/** Stands in the sidebar before "more views" is opened. */
	readonly primary?: true;
	readonly usesThreads?: true;
	/** A dedicated view can group its own workers outside the normal sidebar. */
	readonly groupedThreads?: ComponentType<{ children: (ids: ReadonlySet<string>) => ReactNode }>;
	readonly component: ComponentType<AscendViewProps>;
};

export const AscendViews = ascendWeb.registry<readonly AscendView[], readonly AscendView[]>("views", { version: 1 });

/** Ephemeral Side chat (BTW) pane contributed into every session's `+` side-pane menu. */
export const BtwPane = ascendWeb.sidePart<undefined>("btw");

/** Lightweight Preview side pane (live `pi.ports` chips + URL bar + sandboxed iframe). */
export const PreviewPane = ascendWeb.sidePart<undefined>("preview");
