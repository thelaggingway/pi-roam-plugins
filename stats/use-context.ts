// The chip and breakdown share the same fallback policy. Keep Configure on the feed even when no
// transcript data is needed. Pi watches only the members named in the read set.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, type CompactionSettings, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useMemo } from "react";
import { CompactionDefaults, type ResponseRow } from "./contract.ts";
import { contextSources, resolveContextWindow, usageFromViewEntries } from "./view-usage.ts";

const VIEW = ["view"] as const;
const NO_READ = [] as const;
const SETTINGS = ["settings"] as const;
const WITH_MODEL = ["settings", "model"] as const;
const DEFAULTS = ["value"] as const;
const EMPTY_PARAMS = {};

export function useContextUsage(
	session: SessionId,
	conversation: string | undefined,
	all: readonly ResponseRow[] | undefined,
) {
	const convKey = (conversation ?? all?.[0]?.conversation ?? ROOT_MAIN) as ConversationKey;
	const rows = useMemo(() => all?.filter((row) => row.conversation === convKey), [all, convKey]);
	const last = rows?.at(-1);
	const { view, models } = contextSources(rows);
	const agent = useSessionAgent<readonly ("settings" | "model")[]>(session, models ? WITH_MODEL : SETTINGS);
	const settings = agent.kind === "ready" ? agent.held.data : undefined;
	const choice = settings?.settings?.rows.find((row) => row.conversation === convKey);
	const fallbackModel = models ? settings?.model : undefined;
	const activeModel = choice?.model ?? fallbackModel;
	const offered = useSessionModels(models ? session : undefined, "own");
	const modelRows = offered.kind === "ready" ? offered.rows : undefined;

	const feed = useHeld(
		AgentConversation,
		rows === undefined ? undefined : { session, conversation: convKey },
		view ? VIEW : NO_READ,
	);
	const data = feed.kind === "ready" ? feed.held.data : undefined;
	const transcript = data && "view" in data ? data.view : undefined;
	const entries = (transcript as { readonly entries?: readonly unknown[] } | undefined)?.entries;
	const viewUsage = useMemo(() => usageFromViewEntries(entries), [entries]);
	const windowSize = useMemo(
		() => resolveContextWindow(last?.contextWindow, modelRows, activeModel, last?.model || viewUsage.lastModel),
		[last, modelRows, activeModel, viewUsage.lastModel],
	);

	const threadCompaction = choice?.compaction;
	const defaults = useHeld(CompactionDefaults, threadCompaction == null ? EMPTY_PARAMS : undefined, DEFAULTS);
	const global = defaults.kind === "ready" ? defaults.held.data.value : undefined;
	const effectiveSetting = useMemo<CompactionSettings | null>(
		() =>
			threadCompaction ??
			(global
				? {
						enabled: global.enabled,
						...(global.reserveTokens > 0 ? { reserveTokens: global.reserveTokens } : {}),
						...(global.keepRecentTokens > 0 ? { keepRecentTokens: global.keepRecentTokens } : {}),
					}
				: null),
		[threadCompaction, global],
	);

	return {
		rows,
		convKey,
		viewUsage,
		windowSize,
		threadCompaction,
		effectiveSetting,
		waitingForUsage: view && feed.kind === "loading",
		compactMethod: feed.kind === "ready" ? feed.held.can.configure?.compact : undefined,
		setCompaction: agent.kind === "ready" ? agent.held.can.configure?.setCompaction : undefined,
	};
}
