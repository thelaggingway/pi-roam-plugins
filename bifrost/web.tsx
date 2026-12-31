// Unified Bifrost Manager web facet:
// - Dynamic Bifrost Gateway provider Make + Settings (accepts any local or public URL + API key)
// - Unified 4-tab Bifrost Manager dashboard (Overview, Models, Diagnostics, Maintenance) in Switch app & Ascend Views
// - Combined reasoning-effort feed into Composer from both Gateway providers and optional local models.json

import { Button, Notice, Stack, Text } from "@earendil-works/elanor-react";
import {
	defineFacet,
	type IdOf,
	type InputOf,
	PI_WORKSPACE,
	type ThingId,
	Translations,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	ActionRow,
	appView,
	CloudSyncIcon,
	ErrorLine,
	InputRow,
	type MakeProps,
	MonitoringIcon,
	plugin,
	RefreshIcon,
	RowList,
	RowNote,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useHeld,
	useMakeState,
	useThing,
	useThings,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm } from "@earendil-works/pi-roam/v1/web/auth";
import { ModelsRefreshedRow, ModelsRow, PromptCacheSettings } from "@earendil-works/pi-roam/v1/web/providers";
import { type ComponentType, useCallback, useEffect, useEffectEvent, useState } from "react";
import { type EffortRows, EffortSources } from "../composer/effort-contract.web.ts";
import { usePi } from "../shared/sessions/sessions.ts";
import { BifrostDashboard, BifrostKind, BifrostManager } from "./contract.ts";
import type { BifrostSnapshot, BifrostUsageSnapshot } from "./data.ts";
import { Inspector } from "./inspector.tsx";
import s from "./manager.module.css";
import { messages } from "./messages.ts";
import { hostLabelOf, normalizeBaseUrl } from "./models.ts";

const BIFROST_FLOW = flowOf(BifrostKind);
const MANAGER_PARAMS = {} as const;
const MANAGER_FIELDS = ["available"] as const;

type AscendViews = readonly {
	id: string;
	label: string;
	description: string;
	icon: ComponentType;
	order: number;
	component: ComponentType;
}[];
const AscendViewsRegistry = plugin("ascend").registry<AscendViews, AscendViews>("views", { version: 1 });

function BifrostMake({ onState, blocked, prefill }: MakeProps<InputOf<typeof BifrostKind>>) {
	const [baseUrl, setBaseUrl] = useState(prefill?.baseUrl ?? "");
	const [attempt, setAttempt] = useState<AttemptId | undefined>(undefined);

	const host = hostLabelOf(baseUrl);
	useMakeState(onState, () => {
		if (!host) {
			return {
				kind: "missing",
				line: "Enter a valid local or public http(s) Bifrost URL (e.g. http://127.0.0.1:8083/v1 or https://api.example.com/v1).",
			};
		}
		if (attempt === undefined) {
			return { kind: "missing", line: "Enter your Bifrost API key / Virtual Key below to continue." };
		}
		return {
			kind: "ready",
			input: { baseUrl: normalizeBaseUrl(baseUrl), attempt },
			name: `Bifrost (${host})`,
		};
	}, [baseUrl, attempt, host]);

	return (
		<div data-bifrost-make={blocked ? "blocked" : ""} inert={blocked}>
			<Stack gap="medium">
				<RowList>
					<InputRow
						data={{ "data-bifrost-make-url": "" }}
						label="Base URL"
						onChange={setBaseUrl}
						placeholder="http://127.0.0.1:8083/v1 or https://api.example.com/v1"
						value={baseUrl}
					/>
				</RowList>
				<RowNote>
					Works with both local loopback and public HTTPS Bifrost gateways. Models, context windows, pricing,
					reasoning efforts, and modalities are fetched live from <code>/models</code>.
				</RowNote>
				<SignInForm
					flow={BIFROST_FLOW}
					name="Bifrost Gateway"
					onDone={setAttempt}
					onUndone={() => setAttempt(undefined)}
					press="choices"
				/>
			</Stack>
		</div>
	);
}

const STATUS_READ = ["info", "models"] as const;

function BifrostStatus({ held }: ThingSettingsProps<typeof BifrostKind, typeof STATUS_READ>) {
	const { info, models } = held.data;
	const ok = info.status === "signedIn" && info.catalog.kind === "listed";
	return (
		<Text data-bifrost-status={info.status}>
			{ok
				? `Connected · ${models.rows.length} chat model${models.rows.length === 1 ? "" : "s"}`
				: info.status === "signInAgain"
					? "Sign in again required"
					: `Refresh failed: ${info.catalog.kind === "failed" ? info.catalog.details : "unknown error"}`}
		</Text>
	);
}

const SETTINGS_READ = ["info", "models", "modelsRefreshedAt", "promptCache"] as const;

function BifrostSettings({ thing, held, readOnly }: ThingSettingsProps<typeof BifrostKind, typeof SETTINGS_READ>) {
	const { info, models, modelsRefreshedAt, promptCache } = held.data;
	const manage = readOnly ? undefined : held.can.manage;
	const configure = readOnly ? undefined : held.can.configure;
	const config = useWatch(held.can.configure?.config);

	const [draftUrl, setDraftUrl] = useState(config?.baseUrl ?? "");
	const [editingUrl, setEditingUrl] = useState(false);

	useEffect(() => {
		if (!editingUrl && config?.baseUrl) {
			setDraftUrl(config.baseUrl);
		}
	}, [config?.baseUrl, editingUrl]);

	const refreshing = useAction(manage);
	const keyAction = useAction(manage);
	const urlAction = useAction(configure);

	const urlValid = hostLabelOf(draftUrl) !== undefined;
	const urlChanged = urlValid && normalizeBaseUrl(draftUrl) !== config?.baseUrl;

	return (
		<Stack gap="medium" data-bifrost-settings="">
			{config?.lastError ? (
				<Notice.Root semantic="warning" live={false} defaultOpen>
					<Notice.Icon />
					<Notice.Title>Last gateway refresh failed: {config.lastError}</Notice.Title>
				</Notice.Root>
			) : null}

			<RowList>
				<ModelsRow models={models.rows} providerName={info.providerName} />
				<ModelsRefreshedRow
					refreshedAt={modelsRefreshedAt}
					refresh={
						manage === undefined
							? undefined
							: {
									run: () => void refreshing.run((ctx) => manage.refreshModels({}, ctx)),
									pending: refreshing.pending,
								}
					}
				/>
				{config ? <ValueRow label="Skipped non-chat entries" value={String(config.skippedCount)} /> : null}
				{config ? (
					editingUrl && configure ? (
						<InputRow
							data={{ "data-bifrost-edit-url": "" }}
							label="Base URL"
							onChange={setDraftUrl}
							placeholder="http://127.0.0.1:8083/v1 or https://api.example.com/v1"
							value={draftUrl}
						/>
					) : configure ? (
						<ActionRow label={`Base URL: ${config.baseUrl}`} onChoose={() => setEditingUrl(true)} />
					) : (
						<ValueRow label="Base URL" value={config.baseUrl} />
					)
				) : null}
			</RowList>

			{editingUrl && configure ? (
				<Stack direction="row" gap="small">
					<Button
						disabled={!urlValid || !urlChanged || urlAction.pending}
						onClick={() =>
							void urlAction.run(async (ctx) => {
								await configure.setBaseUrl({ baseUrl: normalizeBaseUrl(draftUrl) }, ctx);
								setEditingUrl(false);
							})
						}
					>
						{urlAction.pending ? "Saving & fetching…" : "Save URL & refresh models"}
					</Button>
					<Button
						hierarchy="secondary"
						disabled={urlAction.pending}
						onClick={() => {
							setDraftUrl(config?.baseUrl ?? "");
							setEditingUrl(false);
						}}
					>
						Cancel
					</Button>
				</Stack>
			) : null}

			<ErrorLine text={refreshing.error ?? urlAction.error ?? keyAction.error} />

			{manage ? (
				<SignInForm
					flow={BIFROST_FLOW}
					Icon={RefreshIcon}
					label="Update API key / Virtual Key"
					name={info.providerName}
					onDone={(attempt) => void keyAction.run((ctx) => manage.signInAgain({ attempt }, ctx))}
					press="row"
				/>
			) : null}

			<PromptCacheSettings provider={thing} promptCache={promptCache} set={manage?.setPromptCache} />
		</Stack>
	);
}

function useVisibleRefresh(active: boolean, refresh: () => void) {
	const load = useEffectEvent(refresh);
	useEffect(() => {
		if (!active) return;
		const tick = () => {
			if (!document.hidden) load();
		};
		tick();
		const timer = window.setInterval(tick, 120_000);
		document.addEventListener("visibilitychange", tick);
		window.addEventListener("focus", tick);
		return () => {
			window.clearInterval(timer);
			document.removeEventListener("visibilitychange", tick);
			window.removeEventListener("focus", tick);
		};
	}, [active]);
}

function BifrostManagerPage() {
	const hold = useHeld(BifrostManager, MANAGER_PARAMS, MANAGER_FIELDS);
	const action = useAction();
	const plain = hold.kind === "ready" ? hold.held.plain : undefined;
	const [data, setData] = useState<BifrostSnapshot>();
	const [usage, setUsage] = useState<BifrostUsageSnapshot>();
	const [usageBusy, setUsageBusy] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState(false);
	const [notice, setNotice] = useState("");

	async function refreshUsage() {
		if (!plain || usageBusy) return;
		setUsageBusy(true);
		try {
			const r = await action.run((ctx) => plain.usage({}, ctx));
			if (r.kind === "done") setUsage(JSON.parse(r.value) as BifrostUsageSnapshot);
		} catch {
			// Keep previous usage snapshot on transient error
		} finally {
			setUsageBusy(false);
		}
	}

	async function refresh() {
		if (!plain || busy) return;
		setBusy(true);
		setError(false);
		try {
			const [snapRes, usageRes] = await Promise.all([
				action.run((ctx) => plain.snapshot({}, ctx)),
				action.run((ctx) => plain.usage({}, ctx)).catch(() => null),
			]);
			if (snapRes.kind === "done") setData(JSON.parse(snapRes.value) as BifrostSnapshot);
			else setError(true);
			if (usageRes && usageRes.kind === "done") setUsage(JSON.parse(usageRes.value) as BifrostUsageSnapshot);
		} catch {
			setError(true);
		} finally {
			setBusy(false);
		}
	}

	async function refreshGateways() {
		if (!plain || busy) return;
		setBusy(true);
		setNotice("Refreshing gateway catalogs…");
		try {
			const r = await action.run((ctx) => plain.refreshAll({}, ctx));
			setNotice(
				r.kind === "done"
					? `Refreshed ${r.value} gateway${r.value === 1 ? "" : "s"}.`
					: "Gateway refresh did not complete.",
			);
		} catch {
			setNotice("Gateway refresh failed.");
		} finally {
			setBusy(false);
			await refresh();
		}
	}

	async function syncFromGateway() {
		if (!plain || busy) return;
		const hasGateways = (data?.gateways.length ?? 0) > 0;
		const hasLocal = data?.local !== null && data?.local !== undefined;
		setBusy(true);
		setNotice("Syncing catalog from upstream gateway…");
		const notes: string[] = [];
		try {
			if (hasLocal) {
				const r = await action.run((ctx) => plain.reconcile({}, ctx));
				notes.push(
					r.kind === "done" && r.value
						? "Local catalog enriched & Pi/CLI synced"
						: "Local sync did not complete (check Maintenance)",
				);
			}
			if (hasGateways) {
				const r = await action.run((ctx) => plain.refreshAll({}, ctx));
				notes.push(
					r.kind === "done"
						? `Refreshed ${r.value} gateway${r.value === 1 ? "" : "s"}`
						: "Gateway refresh did not complete",
				);
			}
			setNotice(notes.length > 0 ? `${notes.join(" · ")}.` : "No Bifrost gateway configured to sync.");
		} catch {
			setNotice("Upstream sync failed.");
		} finally {
			setBusy(false);
			await refresh();
		}
	}

	async function reconcile() {
		if (!plain || busy) return;
		setBusy(true);
		setNotice("Enriching upstream catalog & reconciling local Pi and CLI models…");
		try {
			const r = await action.run((ctx) => plain.reconcile({}, ctx));
			setNotice(
				r.kind === "done" && r.value
					? "Upstream enrichment & local reconciliation complete."
					: "Local reconciliation not completed. Check Maintenance.",
			);
		} catch {
			setNotice("Could not confirm local reconciliation.");
		} finally {
			setBusy(false);
			await refresh();
		}
	}

	useVisibleRefresh(Boolean(plain), refresh);

	if (!plain || !data) {
		return (
			<div className={s.wrap}>
				<div className={s.inner}>
					<h2>Bifrost Manager</h2>
					<p>
						{!plain
							? "Connecting · Pi owner access required"
							: error
								? "Unable to read Bifrost status."
								: "Inspecting Bifrost gateways and catalog…"}
					</p>
					{plain && error && (
						<button type="button" onClick={refresh}>
							Retry
						</button>
					)}
				</div>
			</div>
		);
	}

	return (
		<>
			{notice && (
				<output style={{ display: "block", padding: "8px 16px", fontSize: 13 }} data-bifrost-notice="">
					{notice}
				</output>
			)}
			<Inspector
				data={data}
				usage={usage ?? null}
				usageBusy={usageBusy}
				refreshUsage={refreshUsage}
				busy={busy}
				error={error}
				refresh={refresh}
				syncFromGateway={syncFromGateway}
				refreshGateways={refreshGateways}
				reconcile={reconcile}
			/>
		</>
	);
}

const EFFORTS_READ = ["efforts"] as const;

function GatewayEffortWatcher({
	workspace,
	thing,
	name,
	onReport,
}: {
	readonly workspace: WorkspaceId;
	readonly thing: IdOf<typeof BifrostKind>;
	readonly name: string;
	readonly onReport: (thing: ThingId, rows: EffortRows) => void;
}) {
	const hold = useThing(BifrostKind, workspace, thing, EFFORTS_READ);
	useEffect(() => {
		if (hold.kind !== "ready") return;
		const rows: EffortRows = hold.held.data.efforts.flatMap((entry) => [
			{ providerName: thing, model: entry.model, levels: entry.levels },
			{ providerName: name, model: entry.model, levels: entry.levels },
		]);
		onReport(thing, rows);
		return () => onReport(thing, []);
	}, [hold, name, onReport, thing]);
	return null;
}

function BifrostEffortFeedForWorkspace({
	workspace,
	report,
}: {
	readonly workspace: WorkspaceId;
	readonly report: (rows: EffortRows) => void;
}) {
	const list = useThings(workspace, { kind: BifrostKind });
	const [byThing, setByThing] = useState<ReadonlyMap<ThingId, EffortRows>>(() => new Map());

	useEffect(() => {
		const merged: EffortRows[number][] = [];
		for (const rows of byThing.values()) merged.push(...rows);
		report(merged);
	}, [byThing, report]);

	const handleReport = useCallback((thing: ThingId, rows: EffortRows) => {
		setByThing((prev) => {
			const next = new Map(prev);
			if (rows.length === 0) next.delete(thing);
			else next.set(thing, rows);
			return next;
		});
	}, []);

	if (list.kind !== "ready") return null;
	return (
		<>
			{list.rows.map((item) => (
				<GatewayEffortWatcher
					key={item.thing}
					workspace={workspace}
					thing={item.thing as IdOf<typeof BifrostKind>}
					name={item.name}
					onReport={handleReport}
				/>
			))}
		</>
	);
}

function LocalBifrostEffortFeed({ report }: { readonly report: (rows: EffortRows) => void }) {
	const hold = useHeld(BifrostManager, MANAGER_PARAMS, MANAGER_FIELDS);
	const action = useAction();
	const plain = hold.kind === "ready" ? hold.held.plain : undefined;
	const fetchLevels = useEffectEvent(async () => {
		if (!plain) return;
		const result = await action.run((ctx) => plain.localEfforts({}, ctx));
		return result.kind === "done" ? (JSON.parse(result.value) as EffortRows) : undefined;
	});
	const ready = Boolean(plain);

	useEffect(() => {
		if (!ready) {
			if (hold.kind !== "loading") report([]);
			return;
		}
		let live = true;
		let pending = false;
		let received = false;
		async function tick() {
			if (pending || document.hidden) return;
			pending = true;
			try {
				const rows = await fetchLevels();
				if (live && rows) {
					received = true;
					report(rows);
				}
			} catch {
				// Retain last known effort levels.
			} finally {
				pending = false;
				if (live && !received) report([]);
			}
		}
		void tick();
		const timer = window.setInterval(tick, 120_000);
		document.addEventListener("visibilitychange", tick);
		return () => {
			live = false;
			window.clearInterval(timer);
			document.removeEventListener("visibilitychange", tick);
		};
	}, [ready, report, hold.kind]);
	return null;
}

function BifrostEffortFeed({ report }: { readonly report: (rows: EffortRows) => void }) {
	const pi = usePi();
	const [gatewayRows, setGatewayRows] = useState<EffortRows>([]);
	const [localRows, setLocalRows] = useState<EffortRows>([]);

	useEffect(() => {
		const seen = new Set<string>();
		const combined: EffortRows[number][] = [];
		for (const row of [...gatewayRows, ...localRows]) {
			const key = `${row.providerName}::${row.model}`;
			if (seen.has(key)) continue;
			seen.add(key);
			combined.push(row);
		}
		report(combined);
	}, [gatewayRows, localRows, report]);

	useEffect(() => {
		if (pi === PI_WORKSPACE) setGatewayRows([]);
	}, [pi]);

	return (
		<>
			{pi !== PI_WORKSPACE && <BifrostEffortFeedForWorkspace workspace={pi} report={setGatewayRows} />}
			<LocalBifrostEffortFeed report={setLocalRows} />
		</>
	);
}

export default defineFacet((_host, self) => {
	thingPage(self, BifrostKind, {
		title: messages.message("title"),
		icon: CloudSyncIcon,
		views: [],
		configuration: true,
		make: { component: BifrostMake },
		status: { read: STATUS_READ, component: BifrostStatus },
		settings: { read: SETTINGS_READ, component: BifrostSettings },
	});
	appView(self, {
		id: BifrostDashboard,
		title: messages.message("dashboardTitle"),
		icon: MonitoringIcon,
		component: BifrostManagerPage,
	});
	self.contribute(AscendViewsRegistry, [
		{
			id: "bifrost",
			label: "Bifrost Manager",
			description: "Unified local & remote Bifrost catalog, limits, pricing, and diagnostics",
			icon: MonitoringIcon,
			order: 38,
			component: BifrostManagerPage,
		},
	]);
	self.contribute(EffortSources, [{ id: "bifrost.efforts", component: BifrostEffortFeed }]);
	self.contribute(Translations, messages.translations);
});
