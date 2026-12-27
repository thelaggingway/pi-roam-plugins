// Bifrost Gateway web facet: 2-field Make form (Base URL + API key), live Settings with dynamic Refresh,
// and automatic per-model reasoning-effort feed into Composer's EffortSources registry.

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
	CloudSyncIcon,
	ErrorLine,
	InputRow,
	type MakeProps,
	RefreshIcon,
	RowList,
	RowNote,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useThing,
	useThings,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm } from "@earendil-works/pi-roam/v1/web/auth";
import { ModelsRefreshedRow, ModelsRow, PromptCacheSettings } from "@earendil-works/pi-roam/v1/web/providers";
import { useCallback, useEffect, useState } from "react";
import { type EffortRows, EffortSources } from "../composer/effort-contract.web.ts";
import { usePi } from "../shared/sessions/sessions.ts";
import { BifrostKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { hostLabelOf, normalizeBaseUrl } from "./models.ts";

const BIFROST_FLOW = flowOf(BifrostKind);

function BifrostMake({ onState, blocked, prefill }: MakeProps<InputOf<typeof BifrostKind>>) {
	const [baseUrl, setBaseUrl] = useState(prefill?.baseUrl ?? "");
	const [attempt, setAttempt] = useState<AttemptId | undefined>(undefined);

	const host = hostLabelOf(baseUrl);
	useMakeState(onState, () => {
		if (!host) {
			return {
				kind: "missing",
				line: "Enter a valid http(s) Bifrost gateway URL (e.g. https://api.example.com/v1).",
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
						placeholder="https://api.example.com/v1"
						value={baseUrl}
					/>
				</RowList>
				<RowNote>
					Models, context windows, pricing, reasoning efforts, and modalities are fetched live from{" "}
					<code>/models</code> on creation and whenever you click Refresh models.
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
							placeholder="https://api.example.com/v1"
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

function BifrostEffortFeed({ report }: { readonly report: (rows: EffortRows) => void }) {
	const pi = usePi();
	useEffect(() => {
		if (pi === PI_WORKSPACE) report([]);
	}, [pi, report]);
	return pi === PI_WORKSPACE ? null : <BifrostEffortFeedForWorkspace workspace={pi} report={report} />;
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
	self.contribute(EffortSources, [{ id: "bifrost.efforts", component: BifrostEffortFeed }]);
	self.contribute(Translations, messages.translations);
});
