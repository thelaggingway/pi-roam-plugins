// Central Automations dashboard: 24/7 host-scheduled agent tasks with Sydney + IST dual-timezone display/editing,
// live model/provider/thinking picker, local folder or InstaBox VM targeting, Run Now, and run history.

import { Button, Input } from "@earendil-works/elanor-react";
import { epochOf, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { LocationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { ErrorLine, useAction, useHeld, useLinks } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { LocationPicker } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import styles from "./automations.module.css";
import {
	type AutomationModelConfig,
	type AutomationRecord,
	type AutomationRunRecord,
	type AutomationScheduleSchema,
	AutomationsHub,
	type AutomationTargetConfig,
} from "./contract.ts";
import {
	convertTimeOfDayBetweenZones,
	DEFAULT_PRIMARY_TZ,
	DEFAULT_SECONDARY_TZ,
	describeWeekdays,
	formatTimestampInZone,
	WEEKDAY_SHORT,
} from "./schedule.ts";

const READ_HUB = ["tasks", "canManage", "revision"] as const;
const NO_PARAMS = {} as const;

const COMMON_TIMEZONES = [
	{ value: "Australia/Sydney", label: "Sydney (Australia/Sydney)" },
	{ value: "Asia/Kolkata", label: "India (Asia/Kolkata · IST)" },
	{ value: "UTC", label: "UTC" },
	{ value: "America/Los_Angeles", label: "San Francisco (America/Los_Angeles)" },
	{ value: "America/New_York", label: "New York (America/New_York)" },
	{ value: "Europe/London", label: "London (Europe/London)" },
] as const;

type Props = {
	readonly pi?: WorkspaceId;
	readonly openSession?: (session: SessionId) => void;
};

type EditorDraft = {
	readonly id?: string;
	readonly name: string;
	readonly description: string;
	readonly prompt: string;
	readonly enabled: boolean;
	readonly timezone: string;
	readonly secondaryTimezone: string;
	readonly scheduleType: "fixed_time" | "interval" | "once";
	readonly timeOfDay: string;
	readonly weekdays: readonly number[];
	readonly everyMinutes: string;
	readonly onceLocalIso: string;
	readonly model: ModelChoice | null;
	readonly targetMode: "location" | "instabox-new";
	readonly workspace: string;
	readonly location: LocationChoice | null;
	readonly manualFolder: string;
	readonly instaboxTemplate: string;
	readonly instaboxSnapshotId: string;
	readonly sessionMode: "new" | "reuse";
	readonly reuseSessionId: string;
};

function toLocalDatetimeInput(ms: number): string {
	const d = new Date(ms);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultDraft(defaultWorkspace: string): EditorDraft {
	return {
		name: "",
		description: "",
		prompt: "",
		enabled: true,
		timezone: DEFAULT_PRIMARY_TZ,
		secondaryTimezone: DEFAULT_SECONDARY_TZ,
		scheduleType: "fixed_time",
		timeOfDay: "09:00",
		weekdays: [1, 2, 3, 4, 5],
		everyMinutes: "60",
		onceLocalIso: toLocalDatetimeInput(Date.now() + 3_600_000),
		model: null,
		targetMode: "location",
		workspace: defaultWorkspace,
		location: null,
		manualFolder: "",
		instaboxTemplate: "",
		instaboxSnapshotId: "",
		sessionMode: "new",
		reuseSessionId: "",
	};
}

function draftFromRecord(record: AutomationRecord): EditorDraft {
	const model: ModelChoice | null =
		record.model?.provider && record.model.model
			? {
					provider: record.model.provider as ModelChoice["provider"],
					model: record.model.model as ModelChoice["model"],
					thinking: (record.model.thinking || "off") as ModelChoice["thinking"],
				}
			: null;
	const location: LocationChoice | null =
		record.target.mode === "location" && record.target.machine
			? {
					kind: "folder",
					location: {
						machine: record.target.machine as Location["machine"],
						folder: (record.target.folder || "~") as Location["folder"],
					},
				}
			: null;
	return {
		id: record.id,
		name: record.name,
		description: record.description,
		prompt: record.prompt,
		enabled: record.enabled,
		timezone: record.timezone,
		secondaryTimezone: record.secondaryTimezone,
		scheduleType: record.schedule.type,
		timeOfDay: record.schedule.type === "fixed_time" ? record.schedule.timeOfDay : "09:00",
		weekdays: record.schedule.type === "fixed_time" ? [...record.schedule.weekdays] : [1, 2, 3, 4, 5],
		everyMinutes: record.schedule.type === "interval" ? String(record.schedule.everyMinutes) : "60",
		onceLocalIso:
			record.schedule.type === "once"
				? toLocalDatetimeInput(record.schedule.runAtMs)
				: toLocalDatetimeInput(Date.now() + 3_600_000),
		model,
		targetMode: record.target.mode,
		workspace: record.target.workspace,
		location,
		manualFolder: record.target.folder,
		instaboxTemplate: record.target.instaboxTemplate,
		instaboxSnapshotId: record.target.instaboxSnapshotId,
		sessionMode: record.sessionMode,
		reuseSessionId: record.reuseSessionId,
	};
}

export function AutomationsDashboard({ pi: propPi, openSession }: Props) {
	const hold = useHeld(AutomationsHub, NO_PARAMS, READ_HUB);
	const links = useLinks();
	const tasks = hold.kind === "ready" ? hold.held.data.tasks : [];
	const canManage = hold.kind === "ready" && hold.held.data.canManage;
	const revision = hold.kind === "ready" ? hold.held.data.revision : 0;
	const plain = hold.kind === "ready" ? hold.held.plain : undefined;

	const saveAction = useAction();
	const runAction = useAction();
	const loadAction = useAction();

	const [nowMs, setNowMs] = useState(() => Date.now());
	const [workspaces, setWorkspaces] = useState<readonly { id: WorkspaceId; name: string }[]>([]);
	const [runs, setRuns] = useState<readonly AutomationRunRecord[]>([]);
	const [editing, setEditing] = useState<EditorDraft | null>(null);
	const [expandedRunsId, setExpandedRunsId] = useState<string | null>(null);
	const [runningId, setRunningId] = useState<string | null>(null);
	const [notice, setNotice] = useState<string>();
	const [formError, setFormError] = useState<string>();

	const piRoot = propPi ?? workspaces[0]?.id;
	const offeredModels = useSessionModels(piRoot, "new");
	const models = offeredModels.kind === "ready" ? offeredModels.rows : undefined;

	// Live dual clock updating every 30s.
	useEffect(() => {
		const timer = setInterval(() => setNowMs(Date.now()), 30_000);
		return () => clearInterval(timer);
	}, []);

	const refreshMeta = useEffectEvent(async () => {
		if (!plain || !canManage) return;
		const res = await loadAction.overlap((ctx) =>
			Promise.all([plain.listWorkspaces({}, ctx), plain.listRuns({ limit: 50 }, ctx)]),
		);
		if (res.kind === "done") {
			setWorkspaces(res.value[0]);
			setRuns(res.value[1]);
		}
	});

	useEffect(() => {
		if (!plain || !canManage) return;
		void revision;
		void refreshMeta();
	}, [plain, canManage, revision]);

	const activeCount = tasks.filter((t) => t.enabled).length;
	const totalRuns = tasks.reduce((sum, t) => sum + t.runCount, 0);
	const nextUpcoming = useMemo(() => {
		const candidates = tasks.filter((t) => t.enabled && t.nextRunAt !== null);
		candidates.sort((a, b) => (a.nextRunAt ?? 0) - (b.nextRunAt ?? 0));
		return candidates[0];
	}, [tasks]);

	const openThread = (sessionId: string) => {
		if (!sessionId) return;
		const sid = sessionId as SessionId;
		if (openSession) openSession(sid);
		else links.open({ kind: "workspace", workspace: sid }, { kind: "default" });
	};

	const buildScheduleFromDraft = (draft: EditorDraft): AutomationScheduleSchema | null => {
		if (draft.scheduleType === "fixed_time") {
			if (!/^([01]?\d|2[0-3]):([0-5]\d)$/.test(draft.timeOfDay.trim())) {
				setFormError("Time must be in 24h HH:MM format (e.g. 09:00).");
				return null;
			}
			return {
				type: "fixed_time",
				timeOfDay: draft.timeOfDay.trim(),
				weekdays: [...draft.weekdays].sort((a, b) => a - b),
			};
		}
		if (draft.scheduleType === "interval") {
			const mins = Math.round(Number(draft.everyMinutes));
			if (!Number.isFinite(mins) || mins < 5 || mins > 43_200) {
				setFormError("Interval must be between 5 and 43200 minutes.");
				return null;
			}
			return { type: "interval", everyMinutes: mins };
		}
		const parsed = Date.parse(draft.onceLocalIso);
		if (!Number.isFinite(parsed)) {
			setFormError("Pick a valid one-time date/time.");
			return null;
		}
		return { type: "once", runAtMs: epochOf(parsed) };
	};

	const submitEditor = async () => {
		if (!plain || !editing) return;
		setFormError(undefined);
		setNotice(undefined);
		if (!editing.name.trim()) {
			setFormError("Automation name is required.");
			return;
		}
		if (!editing.prompt.trim()) {
			setFormError("Automation prompt is required.");
			return;
		}
		const schedule = buildScheduleFromDraft(editing);
		if (!schedule) return;

		const modelCfg: AutomationModelConfig | null = editing.model
			? {
					provider: String(editing.model.provider),
					model: String(editing.model.model),
					thinking: editing.model.thinking ? String(editing.model.thinking) : "",
				}
			: null;

		const locMachine =
			editing.targetMode === "location" && editing.location?.kind === "folder"
				? String(editing.location.location.machine)
				: "";
		const locFolder =
			editing.targetMode === "location" && editing.location?.kind === "folder"
				? String(editing.location.location.folder)
				: editing.manualFolder.trim();

		const targetCfg: AutomationTargetConfig = {
			mode: editing.targetMode,
			workspace: editing.workspace.trim(),
			machine: locMachine,
			folder: locFolder,
			instaboxTemplate: editing.instaboxTemplate.trim(),
			instaboxSnapshotId: editing.instaboxSnapshotId.trim(),
		};

		if (editing.id) {
			const res = await saveAction.run((ctx) =>
				plain.update(
					{
						id: editing.id!,
						name: editing.name.trim(),
						description: editing.description.trim(),
						prompt: editing.prompt.trim(),
						enabled: editing.enabled,
						timezone: editing.timezone,
						secondaryTimezone: editing.secondaryTimezone,
						schedule,
						model: modelCfg,
						target: targetCfg,
						sessionMode: editing.sessionMode,
						reuseSessionId: editing.reuseSessionId.trim(),
					},
					ctx,
				),
			);
			if (res.kind === "done") {
				setNotice(`Updated "${res.value.name}".`);
				setEditing(null);
			}
		} else {
			const res = await saveAction.run((ctx) =>
				plain.create(
					{
						name: editing.name.trim(),
						description: editing.description.trim(),
						prompt: editing.prompt.trim(),
						enabled: editing.enabled,
						timezone: editing.timezone,
						secondaryTimezone: editing.secondaryTimezone,
						schedule,
						model: modelCfg,
						target: targetCfg,
						sessionMode: editing.sessionMode,
						reuseSessionId: editing.reuseSessionId.trim(),
					},
					ctx,
				),
			);
			if (res.kind === "done") {
				setNotice(`Created "${res.value.name}".`);
				setEditing(null);
			}
		}
	};

	const toggleTask = async (task: AutomationRecord) => {
		if (!plain) return;
		await saveAction.run((ctx) => plain.update({ id: task.id, enabled: !task.enabled }, ctx));
	};

	const deleteTask = async (task: AutomationRecord) => {
		if (!plain) return;
		await saveAction.run((ctx) => plain.remove({ id: task.id }, ctx));
	};

	const triggerNow = async (task: AutomationRecord) => {
		if (!plain) return;
		setRunningId(task.id);
		setNotice(undefined);
		try {
			const res = await runAction.run((ctx) => plain.runNow({ id: task.id, trigger: "manual" }, ctx));
			if (res.kind === "done") {
				setNotice(
					res.value.status === "launched"
						? `Launched "${task.name}" in a new thread.`
						: `Run failed: ${res.value.error}`,
				);
			}
		} finally {
			setRunningId(null);
		}
	};

	if (hold.kind === "loading") {
		return <div className={styles.root}>Loading automations…</div>;
	}
	if (!canManage) {
		return (
			<div className={styles.root}>
				<p>Only the Pi owner can view and manage host-scheduled automations.</p>
			</div>
		);
	}

	const convertedSecondary =
		editing && editing.scheduleType === "fixed_time"
			? convertTimeOfDayBetweenZones(editing.timeOfDay, editing.timezone, editing.secondaryTimezone, nowMs)
			: null;

	return (
		<div className={styles.root} data-automations-dashboard="">
			<header className={styles.header}>
				<div className={styles.titleGroup}>
					<h1 className={styles.title}>Automations</h1>
					<p className={styles.subtitle}>
						24/7 host-scheduled agent runs across folders &amp; InstaBox VMs. Models can also create and fine-tune
						these via <code>automations__*</code> tools.
					</p>
				</div>
				<div className={styles.clocks}>
					<span className={styles.clockPill}>
						<span>Sydney</span>
						<strong>{formatTimestampInZone(nowMs, DEFAULT_PRIMARY_TZ)}</strong>
					</span>
					<span className={styles.clockPill}>
						<span>IST</span>
						<strong>{formatTimestampInZone(nowMs, DEFAULT_SECONDARY_TZ)}</strong>
					</span>
					<Button
						onClick={() => {
							setFormError(undefined);
							setEditing(defaultDraft(piRoot ?? ""));
						}}
						type="button"
					>
						+ New automation
					</Button>
				</div>
			</header>

			<section className={styles.summaryGrid}>
				<div className={styles.statCard}>
					<span className={styles.statLabel}>Active automations</span>
					<strong className={styles.statValue}>
						{activeCount} / {tasks.length}
					</strong>
					<span className={styles.statSub}>24/7 host scheduler active</span>
				</div>
				<div className={styles.statCard}>
					<span className={styles.statLabel}>Next upcoming run</span>
					{nextUpcoming && nextUpcoming.nextRunAt !== null ? (
						<>
							<strong className={styles.statValue}>{nextUpcoming.name}</strong>
							<span className={styles.statSub}>
								{formatTimestampInZone(nextUpcoming.nextRunAt, nextUpcoming.timezone)} ·{" "}
								{formatTimestampInZone(nextUpcoming.nextRunAt, nextUpcoming.secondaryTimezone)}
							</span>
						</>
					) : (
						<>
							<strong className={styles.statValue}>None scheduled</strong>
							<span className={styles.statSub}>Create or enable an automation</span>
						</>
					)}
				</div>
				<div className={styles.statCard}>
					<span className={styles.statLabel}>Total runs launched</span>
					<strong className={styles.statValue}>{totalRuns}</strong>
					<span className={styles.statSub}>{runs.length} recent runs logged</span>
				</div>
			</section>

			{notice ? <div className={styles.dualPreview}>{notice}</div> : null}
			<ErrorLine text={formError || saveAction.error || runAction.error} />

			{editing ? (
				<section className={styles.editorCard} data-automations-editor="">
					<div className={styles.editorHead}>
						<strong>{editing.id ? `Edit automation · ${editing.name}` : "New scheduled automation"}</strong>
						<Button density="compact" hierarchy="tertiary" onClick={() => setEditing(null)} type="button">
							Cancel
						</Button>
					</div>

					<div className={styles.formGrid}>
						<div className={styles.field}>
							<span className={styles.fieldLabel}>Name</span>
							<Input
								aria-label="Automation name"
								onChange={(e) => setEditing({ ...editing, name: e.currentTarget.value })}
								placeholder="Daily morning repo triage"
								value={editing.name}
							/>
						</div>
						<div className={styles.field}>
							<span className={styles.fieldLabel}>Short description (optional)</span>
							<Input
								aria-label="Automation description"
								onChange={(e) => setEditing({ ...editing, description: e.currentTarget.value })}
								placeholder="Checks overnight PRs, CI status, and posts a summary"
								value={editing.description}
							/>
						</div>
					</div>

					<div className={styles.formGrid}>
						<div className={styles.field}>
							<span className={styles.fieldLabel}>Schedule type</span>
							<select
								aria-label="Schedule type"
								className={styles.select}
								onChange={(e) =>
									setEditing({
										...editing,
										scheduleType: e.currentTarget.value as EditorDraft["scheduleType"],
									})
								}
								value={editing.scheduleType}
							>
								<option value="fixed_time">Daily / specific weekdays at time</option>
								<option value="interval">Every N minutes</option>
								<option value="once">One-time run</option>
							</select>
						</div>

						<div className={styles.field}>
							<span className={styles.fieldLabel}>Schedule timezone (canonical)</span>
							<select
								aria-label="Primary timezone"
								className={styles.select}
								onChange={(e) => setEditing({ ...editing, timezone: e.currentTarget.value })}
								value={editing.timezone}
							>
								{COMMON_TIMEZONES.map((tz) => (
									<option key={tz.value} value={tz.value}>
										{tz.label}
									</option>
								))}
							</select>
						</div>

						<div className={styles.field}>
							<span className={styles.fieldLabel}>Secondary display timezone</span>
							<select
								aria-label="Secondary timezone"
								className={styles.select}
								onChange={(e) => setEditing({ ...editing, secondaryTimezone: e.currentTarget.value })}
								value={editing.secondaryTimezone}
							>
								{COMMON_TIMEZONES.map((tz) => (
									<option key={tz.value} value={tz.value}>
										{tz.label}
									</option>
								))}
							</select>
						</div>
					</div>

					{editing.scheduleType === "fixed_time" ? (
						<>
							<div className={styles.formGrid}>
								<div className={styles.field}>
									<span className={styles.fieldLabel}>Run time in {editing.timezone} (24h HH:MM)</span>
									<input
										aria-label="Run time in primary timezone"
										className={styles.timeInput}
										onChange={(e) => setEditing({ ...editing, timeOfDay: e.currentTarget.value })}
										type="time"
										value={editing.timeOfDay}
									/>
								</div>
								<div className={styles.field}>
									<span className={styles.fieldLabel}>
										Or set directly in {editing.secondaryTimezone} (auto-converts to {editing.timezone})
									</span>
									<input
										aria-label="Run time in secondary timezone"
										className={styles.timeInput}
										onChange={(e) => {
											const converted = convertTimeOfDayBetweenZones(
												e.currentTarget.value,
												editing.secondaryTimezone,
												editing.timezone,
												nowMs,
											);
											if (converted) setEditing({ ...editing, timeOfDay: converted.timeOfDay });
										}}
										type="time"
										value={convertedSecondary?.timeOfDay ?? ""}
									/>
								</div>
							</div>

							<div className={styles.field}>
								<span className={styles.fieldLabel}>
									Days of week (in {editing.timezone}; none = every day)
								</span>
								<div className={styles.dayRow}>
									{WEEKDAY_SHORT.map((label, idx) => {
										const active = editing.weekdays.includes(idx);
										return (
											<button
												className={styles.dayPill}
												data-active={active}
												key={label}
												onClick={() => {
													const next = active
														? editing.weekdays.filter((d) => d !== idx)
														: [...editing.weekdays, idx];
													setEditing({ ...editing, weekdays: next });
												}}
												type="button"
											>
												{label}
											</button>
										);
									})}
								</div>
							</div>

							{convertedSecondary ? (
								<div className={styles.dualPreview}>
									<span>
										<strong>{editing.timezone}:</strong> {editing.timeOfDay} (
										{describeWeekdays(editing.weekdays)})
									</span>
									<span>⇄</span>
									<span>
										<strong>{editing.secondaryTimezone}:</strong> {convertedSecondary.timeOfDay}{" "}
										{convertedSecondary.tzAbbr}
										{convertedSecondary.dayDelta === -1
											? " (previous day)"
											: convertedSecondary.dayDelta === 1
												? " (next day)"
												: " (same day)"}
									</span>
								</div>
							) : null}
						</>
					) : editing.scheduleType === "interval" ? (
						<div className={styles.field}>
							<span className={styles.fieldLabel}>Run every (minutes, 5–43200)</span>
							<Input
								aria-label="Interval minutes"
								onChange={(e) => setEditing({ ...editing, everyMinutes: e.currentTarget.value })}
								value={editing.everyMinutes}
							/>
						</div>
					) : (
						<div className={styles.field}>
							<span className={styles.fieldLabel}>One-time run timestamp (local browser time)</span>
							<input
								aria-label="One-time run timestamp"
								className={styles.timeInput}
								onChange={(e) => setEditing({ ...editing, onceLocalIso: e.currentTarget.value })}
								type="datetime-local"
								value={editing.onceLocalIso}
							/>
						</div>
					)}

					<div className={styles.formGrid}>
						<div className={styles.field}>
							<span className={styles.fieldLabel}>
								Model, provider &amp; thinking (leave default for Pi default)
							</span>
							<div>
								<ModelPicker
									models={models}
									onChange={(next) => setEditing({ ...editing, model: next })}
									value={editing.model}
									variant="ghost"
								/>
							</div>
						</div>

						<div className={styles.field}>
							<span className={styles.fieldLabel}>Project / Workspace</span>
							<select
								aria-label="Project workspace"
								className={styles.select}
								onChange={(e) => setEditing({ ...editing, workspace: e.currentTarget.value })}
								value={editing.workspace}
							>
								<option value="">Global (Pi root)</option>
								{workspaces.map((ws) => (
									<option key={ws.id} value={ws.id}>
										{ws.name}
									</option>
								))}
							</select>
						</div>

						<div className={styles.field}>
							<span className={styles.fieldLabel}>Execution environment</span>
							<select
								aria-label="Execution environment"
								className={styles.select}
								onChange={(e) =>
									setEditing({ ...editing, targetMode: e.currentTarget.value as EditorDraft["targetMode"] })
								}
								value={editing.targetMode}
							>
								<option value="location">Existing machine &amp; folder (This device / SSH / InstaBox)</option>
								<option value="instabox-new">Spawn fresh InstaBox VM per run</option>
							</select>
						</div>
					</div>

					{editing.targetMode === "location" ? (
						<div className={styles.formGrid}>
							{piRoot ? (
								<div className={styles.field}>
									<span className={styles.fieldLabel}>Machine &amp; folder picker</span>
									<LocationPicker
										look="phrase"
										onChange={(next) => setEditing({ ...editing, location: next })}
										takes="choice"
										value={editing.location}
										workspace={piRoot}
									/>
								</div>
							) : null}
							<div className={styles.field}>
								<span className={styles.fieldLabel}>Or manual folder path on This device (optional)</span>
								<Input
									aria-label="Manual folder path"
									onChange={(e) => setEditing({ ...editing, manualFolder: e.currentTarget.value })}
									placeholder="~/code/my-project"
									value={editing.manualFolder}
								/>
							</div>
						</div>
					) : (
						<div className={styles.formGrid}>
							<div className={styles.field}>
								<span className={styles.fieldLabel}>InstaBox template override (blank = Fleet default)</span>
								<Input
									aria-label="InstaBox template"
									onChange={(e) => setEditing({ ...editing, instaboxTemplate: e.currentTarget.value })}
									placeholder="universal"
									value={editing.instaboxTemplate}
								/>
							</div>
							<div className={styles.field}>
								<span className={styles.fieldLabel}>InstaBox snapshot ID override (optional)</span>
								<Input
									aria-label="InstaBox snapshot ID"
									onChange={(e) => setEditing({ ...editing, instaboxSnapshotId: e.currentTarget.value })}
									placeholder="snap_..."
									value={editing.instaboxSnapshotId}
								/>
							</div>
							<div className={styles.field}>
								<span className={styles.fieldLabel}>VM working folder</span>
								<Input
									aria-label="VM working folder"
									onChange={(e) => setEditing({ ...editing, manualFolder: e.currentTarget.value })}
									placeholder="/workspace"
									value={editing.manualFolder}
								/>
							</div>
						</div>
					)}

					<div className={styles.formGrid}>
						<div className={styles.field}>
							<span className={styles.fieldLabel}>Session mode</span>
							<select
								aria-label="Session mode"
								className={styles.select}
								onChange={(e) =>
									setEditing({ ...editing, sessionMode: e.currentTarget.value as "new" | "reuse" })
								}
								value={editing.sessionMode}
							>
								<option value="new">Start a fresh thread each run</option>
								<option value="reuse">Reuse one persistent thread</option>
							</select>
						</div>
						{editing.sessionMode === "reuse" ? (
							<div className={styles.field}>
								<span className={styles.fieldLabel}>Existing thread ID (blank = auto-create on first run)</span>
								<Input
									aria-label="Reuse session ID"
									onChange={(e) => setEditing({ ...editing, reuseSessionId: e.currentTarget.value })}
									placeholder="Leave blank to create on first run"
									value={editing.reuseSessionId}
								/>
							</div>
						) : null}
					</div>

					<label className={styles.field}>
						<span className={styles.fieldLabel}>Prompt instructions</span>
						<textarea
							className={styles.textarea}
							onChange={(e) => setEditing({ ...editing, prompt: e.currentTarget.value })}
							placeholder="Describe what the model should inspect, run, verify, or report on each scheduled run…"
							rows={5}
							value={editing.prompt}
						/>
					</label>

					<div className={styles.actions}>
						<Button disabled={saveAction.pending} onClick={() => void submitEditor()} type="button">
							{editing.id ? "Save changes" : "Create automation"}
						</Button>
						<Button hierarchy="secondary" onClick={() => setEditing(null)} type="button">
							Cancel
						</Button>
					</div>
				</section>
			) : null}

			{tasks.length === 0 ? (
				<div className={styles.empty}>
					<strong>No automations configured yet</strong>
					<span>
						Click <b>+ New automation</b> above, or tell any model in chat to schedule one via{" "}
						<code>automations__create</code>.
					</span>
				</div>
			) : (
				<section className={styles.list}>
					{tasks.map((task) => {
						const taskRuns = runs.filter((r) => r.automationId === task.id);
						const showRuns = expandedRunsId === task.id;
						const dualTime =
							task.schedule.type === "fixed_time"
								? convertTimeOfDayBetweenZones(
										task.schedule.timeOfDay,
										task.timezone,
										task.secondaryTimezone,
										nowMs,
									)
								: null;
						return (
							<article className={styles.card} data-disabled={!task.enabled} key={task.id}>
								<div className={styles.cardTop}>
									<div>
										<div className={styles.cardTitle}>
											<span>{task.name}</span>
											<span className={styles.badge} data-tone={task.enabled ? "on" : undefined}>
												{task.enabled ? "Active" : "Paused"}
											</span>
											{task.target.mode === "instabox-new" ? (
												<span className={styles.badge} data-tone="vm">
													Fresh InstaBox VM
												</span>
											) : null}
											{task.lastRunStatus === "error" ? (
												<span className={styles.badge} data-tone="error">
													Last run failed
												</span>
											) : null}
										</div>
										{task.description ? <div className={styles.statSub}>{task.description}</div> : null}
									</div>

									<div className={styles.actions}>
										<Button
											density="compact"
											disabled={runningId === task.id}
											hierarchy="secondary"
											onClick={() => void triggerNow(task)}
											type="button"
										>
											{runningId === task.id ? "Launching…" : "Run now"}
										</Button>
										<Button
											density="compact"
											hierarchy="secondary"
											onClick={() => void toggleTask(task)}
											type="button"
										>
											{task.enabled ? "Pause" : "Resume"}
										</Button>
										<Button
											density="compact"
											hierarchy="tertiary"
											onClick={() => {
												setFormError(undefined);
												setEditing(draftFromRecord(task));
											}}
											type="button"
										>
											Edit
										</Button>
										<Button
											density="compact"
											hierarchy="tertiary"
											onClick={() => void deleteTask(task)}
											type="button"
										>
											Delete
										</Button>
									</div>
								</div>

								<div className={styles.metaRow}>
									<span>
										<strong>Schedule:</strong>{" "}
										{task.schedule.type === "fixed_time"
											? `${describeWeekdays(task.schedule.weekdays)} · ${task.schedule.timeOfDay} ${task.timezone}${
													dualTime
														? ` (${dualTime.timeOfDay} ${dualTime.tzAbbr}${
																dualTime.dayDelta === -1
																	? " prev day"
																	: dualTime.dayDelta === 1
																		? " next day"
																		: ""
															})`
														: ""
												}`
											: task.schedule.type === "interval"
												? `Every ${task.schedule.everyMinutes} min`
												: `Once at ${formatTimestampInZone(task.schedule.runAtMs, task.timezone)}`}
									</span>
									{task.nextRunAt !== null ? (
										<span>
											<strong>Next:</strong> {formatTimestampInZone(task.nextRunAt, task.timezone)} /{" "}
											{formatTimestampInZone(task.nextRunAt, task.secondaryTimezone)}
										</span>
									) : null}
									<span>
										<strong>Model:</strong>{" "}
										{task.model
											? `${task.model.model}${task.model.thinking ? ` (${task.model.thinking})` : ""}`
											: "Pi default"}
									</span>
									<span>
										<strong>Target:</strong>{" "}
										{task.target.mode === "instabox-new"
											? `InstaBox (${task.target.instaboxSnapshotId || task.target.instaboxTemplate || "default"}) · ${task.target.folder || "/workspace"}`
											: task.target.folder || "Default scratch folder"}
									</span>
								</div>

								<p className={styles.promptPreview}>{task.prompt}</p>

								<div className={styles.actions}>
									{task.lastSessionId ? (
										<Button
											density="compact"
											hierarchy="tertiary"
											onClick={() => openThread(task.lastSessionId)}
											type="button"
										>
											Open last thread
										</Button>
									) : null}
									<Button
										density="compact"
										hierarchy="tertiary"
										onClick={() => setExpandedRunsId(showRuns ? null : task.id)}
										type="button"
									>
										{showRuns ? "Hide runs" : `History (${task.runCount})`}
									</Button>
								</div>

								{showRuns ? (
									<div className={styles.runsList}>
										{taskRuns.length === 0 ? (
											<span className={styles.statSub}>No runs recorded yet.</span>
										) : (
											taskRuns.slice(0, 10).map((run) => (
												<div className={styles.runRow} key={run.id}>
													<span>
														<strong>{run.status === "launched" ? "Launched" : "Error"}</strong> (
														{run.trigger}) · {formatTimestampInZone(run.startedAt, task.timezone)} /{" "}
														{formatTimestampInZone(run.startedAt, task.secondaryTimezone)}
														{run.error ? ` — ${run.error}` : ""}
													</span>
													{run.sessionId ? (
														<Button
															density="compact"
															hierarchy="tertiary"
															onClick={() => openThread(run.sessionId)}
															type="button"
														>
															Open thread
														</Button>
													) : null}
												</div>
											))
										)}
									</div>
								) : null}
							</article>
						);
					})}
				</section>
			)}
		</div>
	);
}
