// A host predating the optional threads prop still supplies its own paging screen.
import { type ComponentType, useMemo, useState } from "react";
import { usePi, useSessions } from "../shared/sessions/sessions.ts";
import { useAgents } from "./agents.tsx";
import type { AscendViewProps, Threads } from "./contract.web.ts";
import { matchedSessionsOf, NO_FILTER } from "./tree.ts";
import { useTriage } from "./use-triage.ts";

export function threadView(View: ComponentType<AscendViewProps & { readonly threads: Threads }>) {
	function Standalone(props: AscendViewProps) {
		const sessions = useSessions(usePi());
		const triage = useTriage();
		const [now] = useState(Date.now);
		const [filter, setFilter] = useState(NO_FILTER);
		const rows = useMemo(
			() =>
				matchedSessionsOf({
					sessions: sessions.rows.filter((row) => !triage.btwSessionIds.has(row.id)),
					triage: triage.of,
					machineOf: () => undefined,
					filter,
					now,
				}),
			[sessions.rows, triage.of, triage.btwSessionIds, filter, now],
		);
		const { agents, watch } = useAgents(rows);
		return (
			<>
				{watch}
				<View
					{...props}
					threads={{ sessions, rows, triage, filter, setFilter, agents, now, controls: null, other: null }}
				/>
			</>
		);
	}
	return function ThreadView(props: AscendViewProps) {
		return props.threads ? <View {...props} threads={props.threads} /> : <Standalone {...props} />;
	};
}
