import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import type { ComponentType } from "react";

export type Surface = "home" | "session" | "acp";
export type Category = "models" | "context" | "development" | "apps" | "workflows";
export type ContextItem = {
	readonly id: string;
	readonly label: string;
	/** Local lookup name, ranked alongside the visible label. */
	readonly alias?: string;
	readonly hint?: string;
	/** Plain text reference for the draft. No automatic execution or send. */
	readonly text?: string;
	/** Optional local-only preview. Never inserted unless text is separately given. */
	readonly preview?: string;
	/** Navigation only. No state-changing remote actions. */
	readonly open?: () => void;
	readonly openLabel?: string;
};
export type ContextReport = {
	readonly items: readonly ContextItem[];
	readonly loading?: boolean;
	readonly notice?: string;
};
export type SourceProps = {
	readonly surface: Surface;
	readonly workspace: WorkspaceId;
	readonly session?: SessionId | undefined;
	readonly conversation?: ConversationKey | undefined;
	readonly query: string;
	/** True only while completing a typed @ reference, never in the picker. */
	readonly inline?: boolean;
	readonly report: (result: ContextReport) => void;
};
export type ContextProvider = {
	/** Optional mark for plugin-rendered rows. Native plain-text suggestions have no icon slot. */
	readonly icon?: ComponentType;
	readonly id: string;
	readonly title: string;
	readonly description: string;
	readonly category: Category;
	readonly surfaces: readonly Surface[];
	readonly source: ComponentType<SourceProps>;
	/** Mount only after a deliberate category pick, never on general search. */
	readonly explicit?: boolean;
	/** Local plain-text results only. Never combine with explicit. */
	readonly inline?: boolean;
	/** Opt in to local filtering before the result limit. Never forward typed text. */
	readonly localQuery?: boolean;
};
const hub = plugin("context-hub");
export const ContextProviders = hub.registry<readonly ContextProvider[], readonly ContextProvider[]>("providers", {
	version: 1,
});
export type BrowseProps = Pick<SourceProps, "surface" | "workspace" | "session" | "conversation"> & {
	readonly insert: (text: string) => void;
};
export const BrowseContext = hub.component<BrowseProps>("browse");
export type Completion = {
	readonly icon?: ComponentType;
	readonly key: string;
	readonly label: string;
	readonly hint: string;
	readonly insert: string;
	readonly score: number;
};
export type CompleteProps = Pick<SourceProps, "surface" | "workspace" | "session" | "conversation" | "query"> & {
	readonly receive: (query: string, items: readonly Completion[]) => void;
};
export const CompleteContext = hub.component<CompleteProps>("complete");
