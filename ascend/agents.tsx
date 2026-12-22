// What each listed session's agent thing says: the machine it works on, and its subagents. Read from the server, never
// starting a session's worker, by a component per session that draws nothing.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { memo, useCallback, useEffect, useState } from "react";
import type { Session } from "../shared/sessions/sessions.ts";

export type Helper = {
	readonly key: ConversationKey;
	readonly name: string;
	readonly model: string;
	readonly run: "busy" | "failed" | "stopped" | "idle";
};
export type Agent = { readonly machine: string | undefined; readonly helpers: readonly Helper[] };
type Agents = ReadonlyMap<string, Agent>;

const READ = ["location", "subagents"] as const;

/** The agents of `sessions` as they are told, and what tells them, to be drawn anywhere. */
export function useAgents(sessions: readonly Session[]) {
	const [agents, setAgents] = useState<Agents>(new Map());
	const onTold = useCallback((session: SessionId, agent: Agent) => {
		setAgents((now) => {
			// Told again as its worker reports: the same words render nothing.
			if (JSON.stringify(now.get(session)) === JSON.stringify(agent)) return now;
			return new Map(now).set(session, agent);
		});
	}, []);
	return { agents, watch: sessions.map(({ id }) => <Watch key={id} onTold={onTold} session={id} />) };
}

const Watch = memo(function Watch({
	session,
	onTold,
}: {
	readonly session: SessionId;
	readonly onTold: (session: SessionId, agent: Agent) => void;
}) {
	const hold = useSessionAgent(session, READ);
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	const location = data?.location;
	const subagents = data?.subagents;
	useEffect(() => {
		if (subagents === undefined) return;
		onTold(session, {
			machine: location?.machine,
			// Pi has the newest first; a list grows downwards.
			helpers: subagents.rows
				.map(({ conversation, name, model, run }) => ({
					key: conversation,
					name,
					model: model?.model ?? "",
					run: run.kind,
				}))
				.reverse(),
		});
	}, [session, location, subagents, onTold]);
	return null;
});
