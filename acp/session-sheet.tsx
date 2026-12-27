// Unified compact ACP session info, settings, controls, diagnostics and usage metrics.
// Header bar + usage footer extracted from `web-session.tsx`: a concise trigger shows the current
// model and status; opening it shows settings (presets, model, thought level, mode, refresh, fork,
// explicit resume when supported and not busy), session metrics (unknown is never shown as zero)
// and capability-aware diagnostics. Desktop opens a popover; mobile opens a bottom sheet.

import { Button, Drawer } from "@earendil-works/elanor-react";
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Action, Held } from "@earendil-works/pi-roam/v1/web";
import { ErrorLine, Popover, useCommand, useLinks, useNarrowViewport, usePopup } from "@earendil-works/pi-roam/v1/web";
import { useId, useState } from "react";
import { OpenModelPickerCommand } from "../composer/commands.web.ts";
import type { Preset } from "../composer/presets.ts";
import type {
	AcpCapabilities,
	AcpSessionKind,
	AcpSessionState,
	AcpSessionStatus,
	AcpUsageMetrics,
} from "./contract.ts";
import styles from "./session-sheet.module.css";

/** The ACP session contract behind `AcpSessionKind`. */
export type AcpSessionContract = (typeof AcpSessionKind)["contract"];

/** The `operate` snapshot of an ACP session hold (`held.can.operate`), when the viewer may operate. */
export type AcpSessionOperate = NonNullable<Held<AcpSessionContract, readonly []>["can"]["operate"]>;

/** Props the ACP session screen passes to `SessionSheet`. */
export type SessionSheetProps = {
	/** Live session state (`held.data.session`). */
	readonly session: AcpSessionState;
	/** Granted `operate` tick, or `undefined` for a read-only viewer. */
	readonly operate?: AcpSessionOperate;
	/** Action created by the parent for control calls (`useAction(held)`). */
	readonly controlAction: Action;
	/** Presets offered for this provider and its known models. */
	readonly offered: readonly Preset[];
	/** Applies a preset alias; the parent runs model + thinking level via `operate` under its action. */
	readonly applyPreset: (alias: string, inline: boolean) => void | Promise<void>;
	/** Whether a control call is already out or the session is active. */
	readonly busy: boolean;
	/** Whether the page-to-Pi connection is interrupted. */
	readonly offline: boolean;
	/** Whether prompt reading is in progress (controls disabled while reading). */
	readonly reading?: boolean;
};

export type MetricValue = {
	readonly key: string;
	readonly label: string;
	readonly value: string;
};

const UNKNOWN = "Unknown";

function finitePositive(value: number): boolean {
	return Number.isFinite(value) && value > 0;
}

function formatCount(value: number): string {
	return finitePositive(value) ? Math.round(value).toLocaleString("en-US") : UNKNOWN;
}

/** Token metrics; anything not reported (`<= 0` or non-finite) is `Unknown`, never a fake zero. */
export function tokenMetrics(usage: AcpUsageMetrics): readonly MetricValue[] {
	const rows: MetricValue[] = [
		{ key: "input", label: "Input tokens", value: formatCount(usage.inputTokens) },
		{ key: "output", label: "Output tokens", value: formatCount(usage.outputTokens) },
	];
	if (finitePositive(usage.cachedTokens)) {
		rows.push({ key: "cached", label: "Cached tokens", value: formatCount(usage.cachedTokens) });
	} else {
		rows.push({ key: "cached", label: "Cached tokens", value: UNKNOWN });
	}
	return rows;
}

/** Context window metrics; unknown when the agent has not reported a context size. */
export function contextMetrics(usage: AcpUsageMetrics): readonly MetricValue[] {
	const size = finitePositive(usage.contextSize) ? Math.round(usage.contextSize).toLocaleString("en-US") : UNKNOWN;
	const used =
		finitePositive(usage.contextSize) && Number.isFinite(usage.contextUsed) && usage.contextUsed >= 0
			? Math.round(usage.contextUsed).toLocaleString("en-US")
			: UNKNOWN;
	return [
		{ key: "contextUsed", label: "Context used", value: used },
		{ key: "contextSize", label: "Context size", value: size },
	];
}

/** Cost, speed and duration metrics; unreported values are `Unknown`, never `$0.0000` / `0.0s`. */
export function performanceMetrics(usage: AcpUsageMetrics): readonly MetricValue[] {
	return [
		{
			key: "cost",
			label: "Cost",
			value: finitePositive(usage.costUsd) ? `$${usage.costUsd.toFixed(4)}` : UNKNOWN,
		},
		{
			key: "speed",
			label: "Speed",
			value: finitePositive(usage.tokensPerSecond) ? `${usage.tokensPerSecond.toFixed(1)} tok/s` : UNKNOWN,
		},
		{
			key: "duration",
			label: "Duration",
			value: finitePositive(usage.durationMs) ? `${(usage.durationMs / 1000).toFixed(1)}s` : UNKNOWN,
		},
	];
}

/** One-line compact footer texts used by `data-acp-usage-*` selectors. */
export function usageSummary(usage: AcpUsageMetrics): {
	readonly tokens: string;
	readonly context: string;
	readonly performance: string;
} {
	const tokens =
		finitePositive(usage.inputTokens) || finitePositive(usage.outputTokens)
			? [
					"Tokens:",
					`in ${formatCount(usage.inputTokens)}`,
					`· out ${formatCount(usage.outputTokens)}`,
					...(finitePositive(usage.cachedTokens) ? [`· cached ${formatCount(usage.cachedTokens)}`] : []),
				].join(" ")
			: "Tokens: Unknown";
	const context =
		finitePositive(usage.contextSize) && Number.isFinite(usage.contextUsed) && usage.contextUsed >= 0
			? `Context: ${Math.round(usage.contextUsed).toLocaleString("en-US")} / ${Math.round(usage.contextSize).toLocaleString("en-US")}`
			: "Context: Unknown";
	const perf = [
		finitePositive(usage.costUsd) ? `$${usage.costUsd.toFixed(4)}` : undefined,
		finitePositive(usage.tokensPerSecond) ? `${usage.tokensPerSecond.toFixed(1)} tok/s` : undefined,
		finitePositive(usage.durationMs) ? `${(usage.durationMs / 1000).toFixed(1)}s` : undefined,
	].filter((part): part is string => part !== undefined);
	return {
		tokens,
		context,
		performance: perf.length > 0 ? perf.join(" · ") : "Performance: Unknown",
	};
}

/** Badge tone class for an ACP session status. */
export function statusTone(status: AcpSessionStatus): "ok" | "warn" | "error" {
	if (status === "running" || status === "waiting_permission" || status === "waiting_elicitation") return "warn";
	if (status === "error") return "error";
	return "ok";
}

/** Display name of the active model from cached models, falling back to its id. */
export function activeModelLabel(session: Pick<AcpSessionState, "models" | "model">): string {
	const active = session.models.find((model) => model.id === session.model);
	return active?.name || session.model || "No model";
}

/** Whether an explicit Resume control should be offered: supported by the agent and not busy. */
export function canResumeSession(
	capabilities: AcpCapabilities,
	operate: AcpSessionOperate | undefined,
	busy: boolean,
): boolean {
	return operate !== undefined && !busy && (capabilities.resumeSession || capabilities.loadSession);
}

/** Whether Fork should be offered: capability advertised, a session id exists, and the viewer may operate. */
export function canForkSession(
	session: Pick<AcpSessionState, "capabilities" | "acpSessionId">,
	operate: AcpSessionOperate | undefined,
): boolean {
	return operate !== undefined && session.capabilities.forkSession && session.acpSessionId.length > 0;
}

export type DiagnosticRow = {
	readonly key: string;
	readonly label: string;
	readonly value: string;
};

/** Capability flags as readable diagnostics. */
export function capabilityDiagnostics(capabilities: AcpCapabilities): readonly DiagnosticRow[] {
	const flag = (on: boolean) => (on ? "Supported" : "Not supported");
	return [
		{
			key: "protocolVersion",
			label: "Protocol",
			value: capabilities.protocolVersion > 0 ? `ACP v${capabilities.protocolVersion}` : UNKNOWN,
		},
		{ key: "resumeSession", label: "Resume session", value: flag(capabilities.resumeSession) },
		{ key: "loadSession", label: "Load session", value: flag(capabilities.loadSession) },
		{ key: "forkSession", label: "Fork session", value: flag(capabilities.forkSession) },
		{ key: "closeSession", label: "Close session", value: flag(capabilities.closeSession) },
	];
}

/** Session diagnostics: identity, capabilities, errors, retry and connection state. */
export function sessionDiagnostics(
	session: AcpSessionState,
	options: { readonly offline: boolean; readonly busy: boolean },
): readonly DiagnosticRow[] {
	const rows: DiagnosticRow[] = [
		{ key: "status", label: "Status", value: session.status },
		{ key: "harness", label: "Harness", value: session.harness },
		{ key: "folder", label: "Working folder", value: session.folder || UNKNOWN },
		{
			key: "acpSessionId",
			label: "ACP session",
			value: session.acpSessionId || "Not started",
		},
		...capabilityDiagnostics(session.capabilities),
		{
			key: "updatedAt",
			label: "Last update",
			value: finitePositive(session.updatedAt) ? new Date(session.updatedAt).toLocaleString() : UNKNOWN,
		},
		{ key: "connection", label: "Pi connection", value: options.offline ? "Interrupted" : "Connected" },
	];
	if (options.busy) rows.push({ key: "busy", label: "Control state", value: "Busy" });
	if (session.retryMessage) rows.push({ key: "retry", label: "Retry", value: session.retryMessage });
	if (session.error) rows.push({ key: "error", label: "Last error", value: session.error });
	return rows;
}

function selectId(base: string, index: number): string {
	return `${base}-${index}`;
}

/** Usage footer (also drawn inside the sheet): compact metrics with unknown values stated as Unknown. */
export function SessionUsageFooter({ usage }: { readonly usage: AcpUsageMetrics }) {
	const summary = usageSummary(usage);
	return (
		<div className={styles.usageFooter} data-acp-usage-footer="">
			<span data-acp-usage-tokens="">{summary.tokens}</span>
			<span data-acp-usage-context="">{summary.context}</span>
			<span data-acp-usage-perf="">{summary.performance}</span>
		</div>
	);
}

/** Concise trigger + desktop popover / mobile bottom sheet for all session info, settings and metrics. */
export function SessionSheet({
	session,
	operate,
	controlAction,
	offered,
	applyPreset,
	busy,
	offline,
	reading = false,
}: SessionSheetProps) {
	const narrow = useNarrowViewport();
	const popup = usePopup();
	const [sheetOpen, setSheetOpen] = useState(false);
	const baseId = useId();
	const controlsDisabled = busy || reading || offline;
	useCommand(OpenModelPickerCommand, () => {
		if (narrow) setSheetOpen((open) => !open);
		else popup.onOpenChange(!popup.open);
	});
	const tone = statusTone(session.status);
	const modelLabel = activeModelLabel(session);
	const thoughtOption = session.configOptions.find(
		(option) =>
			option.category === "thought_level" ||
			option.category === "thinking" ||
			option.id === "thought_level" ||
			option.id === "thinking",
	);
	const diagnostics = sessionDiagnostics(session, { offline, busy });
	const metrics = [
		...tokenMetrics(session.usage),
		...contextMetrics(session.usage),
		...performanceMetrics(session.usage),
	];
	const body = (
		<SessionSheetBody
			baseId={baseId}
			busy={busy}
			controlAction={controlAction}
			controlsDisabled={controlsDisabled}
			diagnostics={diagnostics}
			metrics={metrics}
			modelLabel={modelLabel}
			offered={offered}
			offline={offline}
			operate={operate}
			reading={reading}
			session={session}
			thoughtOption={thoughtOption}
			applyPreset={applyPreset}
		/>
	);
	const trigger = (
		<button
			aria-expanded={narrow ? sheetOpen : popup.open}
			aria-haspopup="dialog"
			aria-label={`Session settings: ${modelLabel}, ${session.status}`}
			className={styles.trigger}
			data-acp-session-trigger=""
			onClick={narrow ? () => setSheetOpen(true) : undefined}
			type="button"
		>
			<span className={styles.triggerModel}>{modelLabel}</span>
			<span className={styles[`badge${tone === "ok" ? "Ok" : tone === "warn" ? "Warn" : "Error"}`]}>
				<span data-acp-session-status={session.status}>{session.status}</span>
			</span>
			<span aria-hidden="true" className={styles.caret} />
		</button>
	);

	if (narrow) {
		return (
			<>
				{trigger}
				<Drawer.Root onOpenChange={setSheetOpen} open={sheetOpen}>
					{sheetOpen ? (
						<Drawer.Portal>
							<Drawer.Backdrop />
							<Drawer.Viewport className={styles.drawerViewport}>
								<Drawer.Popup className={styles.drawer} data-acp-session-sheet="" data-presentation="sheet">
									<span aria-hidden="true" className={styles.drawerHandle} />
									<div className={styles.sheetHead}>
										<Drawer.Title className={styles.sheetTitle}>Session info & settings</Drawer.Title>
										<button
											aria-label="Close session settings"
											className={styles.close}
											onClick={() => setSheetOpen(false)}
											type="button"
										>
											×
										</button>
									</div>
									{body}
								</Drawer.Popup>
							</Drawer.Viewport>
						</Drawer.Portal>
					) : null}
				</Drawer.Root>
			</>
		);
	}

	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger render={trigger} />
			<Popover.Portal>
				<Popover.Positioner align="end" side="bottom" sideOffset={6}>
					<Popover.Popup
						aria-label="Session info and settings"
						className={styles.popover}
						data-acp-session-sheet=""
						data-presentation="popover"
					>
						<div className={styles.sheetHead}>
							<strong className={styles.sheetTitle}>Session info & settings</strong>
							<button
								aria-label="Close session settings"
								className={styles.close}
								onClick={() => popup.onOpenChange(false)}
								type="button"
							>
								×
							</button>
						</div>
						{body}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function SessionSheetBody({
	baseId,
	busy,
	controlAction,
	controlsDisabled,
	diagnostics,
	metrics,
	modelLabel,
	offered,
	offline,
	operate,
	reading,
	session,
	thoughtOption,
	applyPreset,
}: {
	readonly baseId: string;
	readonly busy: boolean;
	readonly controlAction: Action;
	readonly controlsDisabled: boolean;
	readonly diagnostics: readonly DiagnosticRow[];
	readonly metrics: readonly MetricValue[];
	readonly modelLabel: string;
	readonly offered: readonly Preset[];
	readonly offline: boolean;
	readonly operate?: AcpSessionOperate;
	readonly reading: boolean;
	readonly session: AcpSessionState;
	readonly thoughtOption?: AcpSessionState["configOptions"][number];
	readonly applyPreset: (alias: string, inline: boolean) => void | Promise<void>;
}) {
	const links = useLinks();
	const presetId = selectId(baseId, 0);
	const modelId = selectId(baseId, 1);
	const thoughtId = selectId(baseId, 2);
	const modeId = selectId(baseId, 3);
	const showResume = canResumeSession(session.capabilities, operate, busy);
	const showFork = canForkSession(session, operate);
	return (
		<div className={styles.body}>
			{offline ? (
				<output className={styles.offline} data-acp-session-offline="">
					Pi connection interrupted. Check the last turn before sending; controls may fail until reconnected.
				</output>
			) : null}

			<section aria-label="Session controls" className={styles.section}>
				<div className={styles.identity}>
					<span
						className={
							styles[
								`badge${statusTone(session.status) === "ok" ? "Ok" : statusTone(session.status) === "warn" ? "Warn" : "Error"}`
							]
						}
					>
						{session.status}
					</span>
					<span className={styles.badge}>{session.harness}</span>
					<span className={styles.muted} data-acp-session-folder-label="">
						{session.folder}
					</span>
				</div>
				{offline && operate !== undefined && <span className={styles.muted}>Offline: controls unavailable.</span>}

				{operate !== undefined && offered.length > 0 ? (
					<label className={styles.field} htmlFor={presetId}>
						<span className={styles.fieldLabel}>Preset</span>
						<select
							aria-label="ACP presets"
							className={styles.select}
							data-acp-session-presets=""
							disabled={controlsDisabled}
							id={presetId}
							onChange={(event) => {
								const value = event.currentTarget.value;
								if (value) void applyPreset(value, false);
							}}
							value=""
						>
							<option disabled value="">
								@ Presets
							</option>
							{offered.map((preset) => (
								<option key={preset.alias} value={preset.alias}>
									@{preset.alias} · {preset.model}
									{preset.acpLevel ? ` · ${preset.acpLevel}` : ""}
								</option>
							))}
						</select>
					</label>
				) : null}

				{operate !== undefined && session.models.length > 0 ? (
					<label className={styles.field} htmlFor={modelId}>
						<span className={styles.fieldLabel}>Model</span>
						<select
							aria-label="Model"
							className={styles.select}
							data-acp-model-picker=""
							disabled={controlsDisabled}
							id={modelId}
							onChange={(event) => {
								const model = event.currentTarget.value;
								void controlAction.run((ctx) => operate.setModel({ model }, ctx));
							}}
							value={session.model}
						>
							{session.models.map((model) => (
								<option key={model.id} value={model.id}>
									{model.name}
								</option>
							))}
						</select>
					</label>
				) : session.model ? (
					<span className={styles.badge} data-acp-model-badge="">
						{session.model}
					</span>
				) : null}

				{operate !== undefined && thoughtOption && thoughtOption.choices.length > 0 ? (
					<label className={styles.field} htmlFor={thoughtId}>
						<span className={styles.fieldLabel}>Thought level</span>
						<select
							aria-label="Thought level"
							className={styles.select}
							data-acp-thought-picker=""
							disabled={controlsDisabled}
							id={thoughtId}
							onChange={(event) => {
								const value = event.currentTarget.value;
								void controlAction.run((ctx) => operate.setOption({ configId: thoughtOption.id, value }, ctx));
							}}
							value={session.thoughtLevel || thoughtOption.current}
						>
							{thoughtOption.choices.map((choice) => (
								<option key={choice.value} value={choice.value}>
									{choice.name}
								</option>
							))}
						</select>
					</label>
				) : null}

				{operate !== undefined && session.modes.length > 0 ? (
					<label className={styles.field} htmlFor={modeId}>
						<span className={styles.fieldLabel}>Mode</span>
						<select
							aria-label="Mode"
							className={styles.select}
							data-acp-mode-picker=""
							disabled={controlsDisabled}
							id={modeId}
							onChange={(event) => {
								const mode = event.currentTarget.value;
								void controlAction.run((ctx) => operate.setMode({ mode }, ctx));
							}}
							value={session.mode}
						>
							{session.modes.map((mode) => (
								<option key={mode.id} value={mode.id}>
									{mode.name}
								</option>
							))}
						</select>
					</label>
				) : null}

				<div className={styles.actions}>
					{operate !== undefined ? (
						<Button
							className={styles.action}
							data-acp-session-refresh=""
							disabled={controlsDisabled}
							onClick={() => void controlAction.run((ctx) => operate.refreshModels({}, ctx))}
							pending={controlAction.pending}
						>
							Refresh
						</Button>
					) : null}
					{showResume && operate !== undefined ? (
						<Button
							className={styles.action}
							data-acp-session-resume=""
							disabled={controlsDisabled}
							onClick={() => void controlAction.run((ctx) => operate.resume({}, ctx))}
							pending={controlAction.pending}
						>
							Resume
						</Button>
					) : null}
					{showFork && operate !== undefined ? (
						<Button
							className={styles.action}
							data-acp-session-fork=""
							disabled={controlsDisabled}
							onClick={() =>
								void controlAction.run(async (ctx) => {
									const res = await operate.fork({}, ctx);
									if (res.thing && res.workspace) {
										links.open(
											{
												kind: "thing",
												workspace: res.workspace as WorkspaceId,
												thing: res.thing as ThingId,
											},
											{ kind: "default" },
										);
									}
								})
							}
							pending={controlAction.pending}
						>
							Fork
						</Button>
					) : null}
				</div>
				{operate === undefined ? (
					<p className={styles.muted} data-acp-session-readonly="">
						Read-only view: you can inspect session info and metrics, not change controls.
					</p>
				) : null}
				<ErrorLine text={controlAction.error} />
			</section>

			<section aria-label="Session metrics" className={styles.section}>
				<h3 className={styles.sectionTitle}>Usage</h3>
				<dl className={styles.metrics} data-acp-session-metrics="">
					{metrics.map((metric) => (
						<div className={styles.metric} data-metric={metric.key} key={metric.key}>
							<dt>{metric.label}</dt>
							<dd>{metric.value}</dd>
						</div>
					))}
				</dl>
				<SessionUsageFooter usage={session.usage} />
			</section>

			<section aria-label="Session diagnostics" className={styles.section}>
				<details className={styles.diagnostics} data-acp-session-diagnostics="">
					<summary className={styles.sectionTitle}>Diagnostics</summary>
					<dl className={styles.facts}>
						{diagnostics.map((row) => (
							<div className={styles.fact} data-diagnostic={row.key} key={row.key}>
								<dt>{row.label}</dt>
								<dd>{row.value}</dd>
							</div>
						))}
					</dl>
				</details>
				{operate !== undefined &&
				(session.capabilities.resumeSession || session.capabilities.loadSession) === false ? (
					<p className={styles.muted}>
						This agent does not advertise resume or load, so Resume is unavailable. Current model: {modelLabel}
						{reading ? " · reading prompt" : ""}.
					</p>
				) : null}
				{operate !== undefined && session.capabilities.resumeSession && busy ? (
					<p className={styles.muted}>Resume is available after the current turn stops.</p>
				) : null}
			</section>
		</div>
	);
}
