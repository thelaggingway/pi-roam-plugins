import { Button } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ContextItem, ContextProvider, ContextReport, SourceProps } from "../context-hub/contract.web.ts";
import { appItems, filterApps, inlineAppItems, shouldAutoRefreshInline } from "./apps.ts";
import {
	type ExecutorApp,
	type ExecutorAppInspection,
	ExecutorApps,
	ExecutorBridge,
	ExecutorInlineApps,
	ExecutorInlineRefresh,
} from "./contract.ts";
import { type SearchKind, searchExecutor, validQuery } from "./search.ts";

const permission = ["canConfigure"] as const;
const params = {};
const empty: ContextReport = { items: [] };
const loading: ContextReport = { items: [], loading: true };
const EMPTY_APPS: readonly ExecutorApp[] = [];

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

const APPS_READ = ["apps", "loadedAt", "expiresAt"] as const;

/** Subscribes to the owner-only app inventory cache and returns stable empty values when not ready. */
function useApps() {
	const hold = useHeld(ExecutorApps, params, APPS_READ);
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	const ready = hold.kind === "ready" ? hold.held : undefined;
	const apps = ready ? ready.data.apps : EMPTY_APPS;
	const loadedAt = ready ? ready.data.loadedAt : 0;
	const expiresAt = ready ? ready.data.expiresAt : 0;
	const plain = ready?.plain;
	return { hold, owner, ready, apps, loadedAt, expiresAt, plain };
}

/** Outer scope boundary: changing workspace, session, owner or loaded inventory resets local inspect state. */
function Apps(props: SourceProps) {
	const { owner, loadedAt } = useApps();
	const scopeKey = JSON.stringify([props.workspace, props.session, owner, loadedAt]);
	return <AppsSession key={scopeKey} {...props} />;
}

/**
 * Owner-only, explicit Executor apps inventory. Mirrors only Context Hub's existing query/results for insertion;
 * adds a compact inspect selector and Load/Refresh controls, with no second filter box or duplicate list.
 */
function AppsSession({ report, query }: SourceProps) {
	const { hold, owner, ready, apps, loadedAt, plain } = useApps();
	const refresh = useAction(ready);
	const inspect = useAction(ready);
	const [notice, setNotice] = useState("");
	const [selectedSlug, setSelectedSlug] = useState("");
	const [details, setDetails] = useState<ExecutorAppInspection | null>(null);
	const reportKey = useRef("");
	const filtered = useMemo(() => filterApps(apps, query), [apps, query]);
	const activeSlug = filtered.some((app) => app.slug === selectedSlug) ? selectedSlug : "";
	const activeDetails = details && details.slug === activeSlug ? details : null;

	useEffect(() => {
		if (!owner) {
			if (reportKey.current === "denied") return;
			reportKey.current = "denied";
			report({ items: [], notice: "Executor app discovery is owner only." });
			return;
		}
		if (hold.kind !== "ready" || !ready) {
			if (hold.kind === "loading") {
				if (reportKey.current === "loading") return;
				reportKey.current = "loading";
				report({ items: [], loading: true });
				return;
			}
			// Unavailable/failed holds are static; report once to avoid effect loops.
			const key = `unavailable:${hold.kind}`;
			if (reportKey.current === key) return;
			reportKey.current = key;
			report({ items: [], notice: "Executor app discovery requires owner access." });
			return;
		}
		if (loadedAt === 0) {
			if (reportKey.current === "empty") return;
			reportKey.current = "empty";
			report({ items: [], notice: "Choose Load apps to fetch your authorized Executor apps." });
			return;
		}
		const items = appItems(apps, query);
		const key = JSON.stringify([loadedAt, items]);
		if (reportKey.current === key) return;
		reportKey.current = key;
		report({
			items,
			notice:
				items.length === 0
					? apps.length === 0
						? "No authorized Executor apps reported."
						: "No matching apps in the loaded inventory."
					: undefined,
		});
	}, [owner, hold.kind, ready, apps, loadedAt, query, report]);

	const load = async () => {
		if (!owner || !plain) return;
		setNotice("");
		const result = await refresh.run(() => plain.refresh({}, BACKGROUND_CONTEXT));
		if (result.kind === "done") {
			setSelectedSlug("");
			setDetails(null);
			setNotice(result.value.notice || "App inventory loaded from Executor.");
		}
	};
	const runInspect = async () => {
		if (!owner || !plain || !activeSlug) return;
		setNotice("");
		const result = await inspect.run(() => plain.inspect({ slug: activeSlug }, BACKGROUND_CONTEXT));
		if (result.kind === "done") {
			setDetails(result.value);
			if (result.value.notice) setNotice(result.value.notice);
		}
	};

	if (!owner) return <span>Only the Pi owner can discover Executor apps.</span>;
	if (hold.kind !== "ready" || !ready) {
		return <span>{hold.kind === "loading" ? "Checking owner access…" : "Executor app discovery unavailable."}</span>;
	}
	return (
		<div style={{ display: "grid", gap: 8 }} data-executor-apps="">
			<div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
				<Button
					data-executor-load=""
					type="button"
					density="compact"
					hierarchy="secondary"
					disabled={refresh.pending}
					onClick={() => void load()}
				>
					{refresh.pending ? "Loading…" : loadedAt === 0 ? "Load apps" : "Refresh apps"}
				</Button>
				<span>
					{loadedAt === 0
						? "No inventory loaded yet."
						: `${filtered.length} of ${apps.length} loaded items listed below.`}
				</span>
			</div>
			{loadedAt > 0 ? (
				<div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
					<label style={{ fontSize: "0.85rem" }}>
						Choose app to inspect{" "}
						<select
							aria-label="Choose app to inspect"
							disabled={inspect.pending}
							value={activeSlug}
							onChange={(event) => {
								setSelectedSlug(event.currentTarget.value);
								setDetails(null);
								setNotice("");
							}}
						>
							<option value="">{filtered.length ? "Select an app…" : "No matching apps"}</option>
							{filtered.map((app) => (
								<option key={app.slug} value={app.slug}>
									{app.name} ({app.slug})
								</option>
							))}
						</select>
					</label>
					<Button
						data-executor-inspect=""
						type="button"
						density="compact"
						hierarchy="secondary"
						disabled={!activeSlug || inspect.pending}
						onClick={() => void runInspect()}
					>
						{inspect.pending ? "Inspecting…" : "Inspect"}
					</Button>
					{activeDetails ? (
						<div style={{ fontSize: "0.85rem", width: "100%" }} data-executor-inspect-details="">
							<div>
								Tools ({activeDetails.tools.length}):{" "}
								{activeDetails.tools.length ? activeDetails.tools.slice(0, 20).join(", ") : "none reported"}
							</div>
							<div>
								Skills ({activeDetails.skills.length}):{" "}
								{activeDetails.skills.length ? activeDetails.skills.slice(0, 20).join(", ") : "none reported"}
							</div>
						</div>
					) : null}
				</div>
			) : null}
			{notice ? <output>{notice}</output> : null}
			{refresh.error || inspect.error ? <span>{refresh.error || inspect.error}</span> : null}
			<span style={{ fontSize: "0.82rem", color: "var(--muted, #64748b)" }}>
				Discovery only: app names, slugs and optional tool/skill names. No source, configuration, account or
				credential data, and no tool calls. Use the results below to preview and insert a reference.
			</span>
		</div>
	);
}

/** Reports a stable empty result once without subscribing to ExecutorApps. */
function EmptyRefs({ report }: Pick<SourceProps, "report">) {
	const reported = useRef(false);
	useEffect(() => {
		if (reported.current) return;
		reported.current = true;
		report({ items: [] });
	}, [report]);
	return null;
}

// Matching stays local. Only an explicitly opted-in inline mount may request an inventory refresh.
// Does not subscribe to ExecutorApps unless opted in AND the caller is the owner.
function AppRefs(props: SourceProps) {
	const [inline] = usePreference(ExecutorInlineApps);
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	if (inline !== true || !owner) return <EmptyRefs report={props.report} />;
	return <AppRefsSession {...props} />;
}

function AppRefsSession({ report, workspace, session, query, inline }: SourceProps) {
	const { hold, apps, loadedAt, expiresAt, plain } = useApps();
	const [refreshOptIn] = usePreference(ExecutorInlineRefresh);
	const refresh = useAction(hold.kind === "ready" ? hold.held : undefined);
	const refreshAttempted = useRef(false);
	const refreshQuery = useRef<string | undefined>(undefined);
	useEffect(() => {
		if (!plain || !inline || !refreshOptIn || refreshQuery.current === query) return;
		refreshQuery.current = query;
		if (
			!shouldAutoRefreshInline({
				inline,
				optedIn: true,
				refreshOptIn,
				owner: true,
				ready: hold.kind === "ready",
				loadedAt,
				expiresAt,
				failed: false,
				attempted: refreshAttempted.current,
				now: Date.now(),
			})
		)
			return;
		refreshAttempted.current = true;
		void refresh.run((ctx) => plain.refresh({ lazy: true }, ctx));
	}, [query, inline, refreshOptIn, hold.kind, plain, loadedAt, expiresAt, refresh]);
	const scope = JSON.stringify([workspace, session, loadedAt, apps.length, inline === true]);
	const last = useRef("");
	useEffect(() => {
		if (hold.kind !== "ready" || loadedAt === 0) {
			if (last.current === "empty") return;
			last.current = "empty";
			report({ items: [] });
			return;
		}
		// Query is local matching only (never forwarded); filter before bounding to 80; typing does not re-report
		// identical results for the same query.
		const items: ContextItem[] = inlineAppItems(apps, query);
		const key = JSON.stringify([scope, query, items]);
		if (key === last.current) return;
		last.current = key;
		report({ items });
	}, [hold.kind, loadedAt, apps, query, report, scope]);
	return null;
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
export const executorSources: ContextProvider[] = [
	{
		id: "executor.apps",
		title: "Executor apps",
		description: "Owner-only authorized apps. Load on demand, filter locally, inspect tool and skill names.",
		category: "apps",
		explicit: true,
		surfaces: ["home", "session", "acp"],
		source: Apps,
	},
	provider("tools", "Executor tools", "Find tool paths without running them."),
	provider("memory", "Workspace memory", "Search Executor workspace memory by text."),
	provider("notion", "Notion pages", "Search page titles and references via Executor."),
	{
		id: "executor.app-refs",
		title: "Executor app references",
		description: "Cached app names and slugs. Enable inline matching in Settings → Executor.",
		category: "context",
		surfaces: ["home", "session", "acp"],
		inline: true,
		localQuery: true,
		source: AppRefs,
	},
];
