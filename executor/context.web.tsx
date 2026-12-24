import { Button } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ContextProvider, ContextReport, SourceProps } from "../context-hub/contract.web.ts";
import { ExecutorBridge } from "./contract.ts";
import { type SearchKind, searchExecutor, validQuery } from "./search.ts";

const permission = ["canConfigure"] as const;
const params = {};
const empty: ContextReport = { items: [] };
const loading: ContextReport = { items: [], loading: true };

function Search({ query, report, kind, workspace, session }: SourceProps & { kind: SearchKind }) {
	const hold = useHeld(ExecutorBridge, params, permission);
	const bridge = hold.kind === "ready" && hold.held.data.canConfigure ? hold.held.plain : undefined;
	const scope = JSON.stringify([workspace, session, query, !!bridge]);
	const [state, setState] = useState({ scope, result: empty });
	const result = scope === state.scope ? state.result : empty;
	const active = useRef<symbol | null>(null);
	const [paused, setPaused] = useState(false);
	// Invalidate discovery between CLI steps, including on close or permission loss.
	useLayoutEffect(() => {
		active.current = null;
		setState({ scope, result: empty });
		return () => {
			active.current = null;
		};
	}, [scope]);
	useEffect(() => {
		report(result);
	}, [result, report]);
	const search = async () => {
		if (!bridge || active.current || paused || !validQuery(query)) return;
		const token = Symbol();
		active.current = token;
		setState({ scope, result: loading });
		const next = await searchExecutor(kind, query.trim(), async (request) => {
			if (active.current !== token) throw new Error("Cancelled");
			return bridge.runCli(request, BACKGROUND_CONTEXT);
		});
		if (active.current === token) {
			active.current = null;
			setPaused(next.paused);
			setState({ scope, result: next.report });
		}
	};
	if (!bridge)
		return <span>{hold.kind === "loading" ? "Checking access…" : "Only the Pi owner can search Executor."}</span>;
	return (
		<div style={{ display: "flex", gap: 8, alignItems: "center" }}>
			<Button
				type="button"
				density="compact"
				disabled={!validQuery(query) || paused || result === loading}
				onClick={() => void search()}
			>
				Search
			</Button>
			<span>
				{paused
					? "Approval pending. Continue in Executor."
					: !validQuery(query)
						? "Enter 1–160 characters, without a leading dash or line breaks."
						: `Send this query to ${kind === "notion" ? "Notion via Executor" : "Executor"}.`}
			</span>
		</div>
	);
}

function provider(kind: SearchKind, title: string, description: string): ContextProvider {
	return {
		id: `executor.${kind}`,
		title,
		description,
		category: "apps",
		explicit: true,
		surfaces: ["home", "session", "acp"],
		source: (props) => <Search {...props} kind={kind} />,
	};
}
export const executorSources = [
	provider("tools", "Executor tools", "Find tool paths without running them."),
	provider("memory", "Workspace memory", "Search Executor workspace memory by text."),
	provider("notion", "Notion pages", "Search page titles and references via Executor."),
];
