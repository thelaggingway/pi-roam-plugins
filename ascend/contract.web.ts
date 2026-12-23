// What other plugins use of Ascend: the registry of its views. A plugin adds its view once, here, and it stands in the
// sidebar, the icon rails, the Views directory, the phone's bar and the keyboard shortcuts.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { type Command, type OnPiece, plugin } from "@earendil-works/pi-roam/v1/web";
import type { ComponentType } from "react";

const ascendWeb = plugin("ascend");

// Separate defaults for live sections and the tucked-away Settled and Archived buckets.
export const SectionOpen = ascendWeb.pageSlot<boolean>("section-open", { initial: true });
export const BucketOpen = ascendWeb.pageSlot<boolean>("bucket-open", { initial: false });

/** What a view gets: its piece of the address, how it changes it, and the way to a session without leaving Ascend. */
export type AscendViewProps = {
	readonly piece: readonly string[];
	readonly onPiece: OnPiece;
	/** Warm a known destination on primary press. The host resolves the latest main conversation. */
	readonly prepareSession?: (session: SessionId) => void;
	readonly openSession: (session: SessionId) => void;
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
	readonly component: ComponentType<AscendViewProps>;
};

export const AscendViews = ascendWeb.registry<readonly AscendView[], readonly AscendView[]>("views", { version: 1 });

/** Ephemeral Side chat (BTW) pane contributed into every session's `+` side-pane menu. */
export const BtwPane = ascendWeb.sidePart<undefined>("btw");

/** Lightweight Preview side pane (live `pi.ports` chips + URL bar + sandboxed iframe). */
export const PreviewPane = ascendWeb.sidePart<undefined>("preview");
