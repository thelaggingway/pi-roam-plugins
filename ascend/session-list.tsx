// The unified sidebar session list: native Pi sessions + folded ACP sessions, T3-fork-grade filter panel
// (Last | Older than + custom hrs + quick presets, 2×2 multi-select dropdowns for machines/projects/groups/labels,
// saved lenses, bulk Settle N / Archive N with confirmation), and collapsible Settled & Archived buckets.

import { type EpochMs, type SessionId, uuidv7, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ArchiveIcon,
	CheckIcon,
	ChevronRightIcon,
	ConfirmSheet,
	ContextMenu,
	ErrorLine,
	HistoryIcon,
	Popover,
	SmartToyIcon,
	TaskAltIcon,
	useAction,
	useArchived,
	useHeldEach,
	usePageSlot,
	usePopup,
	usePreHold,
	useTargetNames,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { markOf, reasonOf, SessionMark, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { memo, type ReactNode, startTransition, useEffect, useMemo, useOptimistic, useState } from "react";
import { prepareSession } from "../shared/sessions/ahead.ts";
import type { Session } from "../shared/sessions/sessions.ts";
import { type AcpSessionItem, acpHarnessLabel, acpStatusToState } from "./acp-sessions.tsx";
import type { Agent } from "./agents.tsx";
import styles from "./ascend.module.css";
import { AscendApp } from "./contract.ts";
import { BucketOpen, SectionOpen } from "./contract.web.ts";
import { LENSES_MAX, LensesPreference, type SavedLens } from "./lenses.ts";
import type { Look } from "./look.ts";
import { acpSpot, HOME, sessionSpot, shownAcp, shownSession } from "./route.ts";
import { SessionItems } from "./session-menu.tsx";
import type { Shell } from "./shell.tsx";
import {
	type BulkEligibilityResult,
	type Filter,
	filterAcpSessions,
	filterBulkEligibleSessions,
	filtersOn,
	formatTimeFilterChip,
	isAway,
	matchedSessionsOf,
	NO_FILTER,
	type Node,
	resolveTimeWindowMs,
	STATUSES,
	type Status,
	sectionsOf,
	TIME_PRESETS,
	UNGROUPED_ID,
} from "./tree.ts";

type Props = { readonly shell: Shell };

const MINUTE = 60_000;
const NO_READ = [] as const;

/** The minute, so a snooze that ran out brings its session back by itself. */
function useNow(filter: Filter, triage: Shell["triage"]): number {
	const [now, setNow] = useState(() => Date.now());
	const timeFilter = filter.timeWindow !== "all";
	const latestSnooze = useMemo(() => {
		let latest = 0;
		for (const row of triage.of.values()) latest = Math.max(latest, row.snoozedUntil);
		return latest;
	}, [triage.of]);
	const active = timeFilter || latestSnooze > now;
	useEffect(() => {
		if (!active) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), MINUTE);
		return () => clearInterval(timer);
	}, [active]);
	return now;
}

// Echo keystrokes locally while React schedules filtering and the rest of the shell.
function SessionSearch({ filter, setFilter }: Pick<Shell, "filter" | "setFilter">) {
	const [query, show] = useOptimistic(filter.query);
	return (
		<input
			aria-label="Search sessions"
			className={styles.search}
			onChange={(event) => {
				const next = event.currentTarget.value;
				startTransition(() => {
					show(next);
					setFilter({ ...filter, query: next });
				});
			}}
			placeholder="Search sessions"
			value={query}
		/>
	);
}

type BulkAsk = { readonly action: "settle" | "archive"; readonly result: BulkEligibilityResult<Session> };

export function SessionList({ shell }: Props) {
	const { sessions, acpSessions, triage, agents, fleet, look, filter, setFilter } = shell;
	const [open, setOpen] = useState(false);
	const [bulkAsk, setBulkAsk] = useState<BulkAsk>();
	const [lenses, saveLenses] = usePreference(LensesPreference);
	const lensAction = useAction();
	const more = useAction();
	const now = useNow(filter, triage);
	const by = look.sections ?? (look.byProject ? "project" : "none");
	const on = filtersOn(filter);
	const machineFilter = filter.machines.length > 0 || filter.vmOnly === true;
	const machines = machineFilter ? agents : undefined;
	const vmMachines = filter.vmOnly ? fleet.machineIds : undefined;
	const matches = useMemo(
		() => ({
			sessions: sessions.rows,
			triage: triage.of,
			labelsOf: triage.labelsOf,
			machineOf: (id: string) => machines?.get(id)?.machine,
			...(vmMachines === undefined ? {} : { vmMachines }),
			filter,
			now,
		}),
		[sessions.rows, triage.of, triage.labelsOf, machines, vmMachines, filter, now],
	);
	const matchedSessions = useMemo(() => matchedSessionsOf(matches), [matches]);
	const sections = useMemo(
		() => sectionsOf({ ...matches, by, groups: triage.groups }, matchedSessions),
		[matches, by, triage.groups, matchedSessions],
	);
	const bulkSettle = useMemo(
		() =>
			open || on > 0
				? filterBulkEligibleSessions(matchedSessions, "settle", triage.of, now, sessions.rows)
				: undefined,
		[open, on, matchedSessions, triage.of, now, sessions.rows],
	);
	const bulkArchive = useMemo(
		() => (open ? filterBulkEligibleSessions(matchedSessions, "archive", triage.of, now, sessions.rows) : undefined),
		[open, matchedSessions, triage.of, now, sessions.rows],
	);
	const visibleAcp = useMemo(
		() =>
			filterAcpSessions(
				acpSessions.map((item) => ({ ...item, state: acpStatusToState(item.status) })),
				filter,
				now,
			),
		[acpSessions, filter, now],
	);
	const settledRows = useMemo(
		() => sessions.rows.filter((session) => isAway(session, triage.of.get(session.id), now)),
		[sessions.rows, triage.of, now],
	);
	const loadMore = sessions.more;
	const showBottomBuckets = on === 0 && filter.query.trim() === "";
	const totalVisible = sections.length + visibleAcp.length;
	const totalAll = sessions.rows.length + acpSessions.length;

	const saveCurrentLens = (name: string) => {
		const trimmed = name.trim().slice(0, 48);
		if (trimmed === "" || lenses.length >= LENSES_MAX) return;
		const next: SavedLens = {
			id: uuidv7(),
			name: trimmed,
			filter: {
				query: filter.query,
				statuses: [...filter.statuses],
				timeWindow: filter.timeWindow,
				timeDirection: filter.timeDirection,
				customHours: filter.customHours,
				projects: [...filter.projects],
				groups: [...filter.groups],
				labels: [...filter.labels],
				machines: [...filter.machines],
				...(filter.vmOnly === true ? { vmOnly: true } : {}),
			},
		};
		void lensAction.overlap((ctx) => saveLenses([...lenses, next], ctx));
	};

	const removeLens = (id: string) => {
		void lensAction.overlap((ctx) =>
			saveLenses(
				lenses.filter((lens) => lens.id !== id),
				ctx,
			),
		);
	};

	return (
		<section aria-label="Sessions" className={styles.sessions} data-compact={look.compact ? "" : undefined}>
			<div className={styles.find}>
				<SessionSearch filter={filter} setFilter={setFilter} />
				<button
					aria-expanded={open}
					aria-label="Filters"
					className={styles.filterButton}
					data-on={on > 0 ? "" : undefined}
					data-ascend-filters={on}
					onClick={() => setOpen(!open)}
					type="button"
				>
					<FilterMark />
					{on === 0 ? null : on}
				</button>
			</div>

			{lenses.length > 0 ? (
				<div className={styles.lensBar} data-ascend-lenses="">
					{lenses.map((lens) => (
						<span className={styles.lensPill} key={lens.id}>
							<button
								onClick={() => {
									const legacy =
										lens.filter.status !== undefined && lens.filter.status !== "open"
											? [lens.filter.status]
											: [];
									setFilter({
										...NO_FILTER,
										query: lens.filter.query,
										statuses: lens.filter.statuses ?? legacy,
										timeWindow: lens.filter.timeWindow,
										timeDirection: lens.filter.timeDirection,
										customHours: lens.filter.customHours,
										projects: lens.filter.projects,
										groups: lens.filter.groups,
										labels: lens.filter.labels,
										machines: lens.filter.machines,
										vmOnly: lens.filter.vmOnly === true,
									});
								}}
								type="button"
							>
								{lens.name}
							</button>
							<button
								aria-label={`Remove lens ${lens.name}`}
								className={styles.lensDrop}
								onClick={() => removeLens(lens.id)}
								type="button"
							>
								×
							</button>
						</span>
					))}
				</div>
			) : null}

			{bulkArchive && bulkSettle ? (
				<Filters
					bulkArchive={bulkArchive}
					bulkSettle={bulkSettle}
					by={by}
					on={on}
					onAskBulk={setBulkAsk}
					onSaveLens={saveCurrentLens}
					shell={shell}
				/>
			) : bulkSettle ? (
				<ActiveChips
					bulkSettle={bulkSettle}
					filter={filter}
					onAskSettle={() => setBulkAsk({ action: "settle", result: bulkSettle })}
					onReset={() => setFilter({ ...NO_FILTER, query: filter.query })}
				/>
			) : null}

			{bulkAsk === undefined ? null : (
				<BulkConfirmSheet
					ask={bulkAsk}
					matchedSessions={matchedSessions}
					onClose={() => setBulkAsk(undefined)}
					shell={shell}
				/>
			)}

			{filter.statuses.length === 1 && filter.statuses[0] === "archived" ? (
				<Archived filter={filter} pi={shell.pi} />
			) : (
				<WithMenu shell={shell}>
					<div className={styles.rows}>
						{sections.map(({ key, title, nodes }) => (
							<SessionSection key={key} nodes={nodes} now={now} sectionKey={key} shell={shell} title={title} />
						))}
						{visibleAcp.length > 0 ? <AcpSection items={visibleAcp} shell={shell} /> : null}
						{filter.statuses.includes("archived") ? (
							<div className={styles.sidebarBucket}>
								<div className={styles.group}>Archived</div>
								<Archived filter={filter} pi={shell.pi} />
							</div>
						) : null}
						{totalVisible === 0 && !filter.statuses.includes("archived") && !sessions.loading ? (
							<p className={styles.quiet}>
								{totalAll === 0 ? (
									"No sessions yet."
								) : (
									<>
										No session matches.{" "}
										{on === 0 && filter.query === "" ? null : (
											<button className={styles.more} onClick={() => setFilter(NO_FILTER)} type="button">
												Clear filters
											</button>
										)}
									</>
								)}
							</p>
						) : null}
						{loadMore === undefined ? null : (
							<button
								className={styles.more}
								disabled={more.pending}
								onClick={() => more.run(loadMore)}
								type="button"
							>
								Older sessions
							</button>
						)}
						{showBottomBuckets ? <SettledBucket rows={settledRows} shell={shell} /> : null}
						{showBottomBuckets ? <ArchivedBucket pi={shell.pi} /> : null}
						<ErrorLine text={sessions.error ?? triage.error ?? more.error ?? lensAction.error} />
					</div>
				</WithMenu>
			)}
		</section>
	);
}

/** Compact active filter summary chips when the filter panel is collapsed. */
function ActiveChips({
	filter,
	bulkSettle,
	onAskSettle,
	onReset,
}: {
	readonly filter: Filter;
	readonly bulkSettle: BulkEligibilityResult<Session>;
	readonly onAskSettle: () => void;
	readonly onReset: () => void;
}) {
	const hasTime = resolveTimeWindowMs(filter.timeWindow, filter.customHours) !== null;
	return (
		<div className={styles.activeChipRow} data-ascend-active-chips="">
			{filter.statuses.length > 0 ? (
				<span className={styles.activeFilterTag}>
					{filter.statuses.map((s) => STATUSES.find(([k]) => k === s)?.[1] ?? s).join(" + ")}
				</span>
			) : null}
			{hasTime ? (
				<span className={styles.activeFilterTag}>
					{formatTimeFilterChip(filter.timeWindow, filter.customHours, filter.timeDirection)}
				</span>
			) : null}
			{filter.machines.length > 0 ? (
				<span className={styles.activeFilterTag}>
					{filter.machines.length} {filter.machines.length === 1 ? "env" : "envs"}
				</span>
			) : null}
			{filter.projects.length > 0 ? (
				<span className={styles.activeFilterTag}>
					{filter.projects.length} {filter.projects.length === 1 ? "project" : "projects"}
				</span>
			) : null}
			{filter.groups.length > 0 ? (
				<span className={styles.activeFilterTag}>
					{filter.groups.length} {filter.groups.length === 1 ? "group" : "groups"}
				</span>
			) : null}
			{filter.labels.length > 0 ? (
				<span className={styles.activeFilterTag}>
					{filter.labels.length === 1 ? `#${filter.labels[0]}` : `${filter.labels.length} labels`}
				</span>
			) : null}
			{filter.vmOnly === true ? <span className={styles.activeFilterTag}>InstaBox VMs</span> : null}
			{bulkSettle.eligible.length > 0 ? (
				<button className={styles.activeFilterChip} onClick={onAskSettle} type="button">
					Settle {bulkSettle.eligible.length}
				</button>
			) : null}
			<button className={styles.resetLink} onClick={onReset} type="button">
				Reset
			</button>
		</div>
	);
}

/** Confirmation sheet executing bulk Settle or bulk Archive across matched eligible sessions. */
function BulkConfirmSheet({
	ask: { action },
	matchedSessions,
	shell,
	onClose,
}: {
	readonly ask: BulkAsk;
	readonly matchedSessions: readonly Session[];
	readonly shell: Shell;
	readonly onClose: () => void;
}) {
	const live = useMemo(
		() => filterBulkEligibleSessions(matchedSessions, action, shell.triage.of, Date.now(), shell.sessions.rows),
		[matchedSessions, action, shell.triage.of, shell.sessions.rows],
	);
	const parentIds = useMemo(() => [...new Set(live.eligible.map((session) => session.project))], [live.eligible]);
	const parentParams = useMemo(() => parentIds.map((workspace) => ({ workspace })), [parentIds]);
	const parentHolds = useHeldEach(Workspace, parentParams, NO_READ);

	const skippedNotes: string[] = [];
	if (live.skippedPinned > 0) skippedNotes.push(`${live.skippedPinned} pinned`);
	if (live.skippedWorking > 0) skippedNotes.push(`${live.skippedWorking} working/waiting`);
	if (live.skippedAlready > 0) skippedNotes.push(`${live.skippedAlready} already settled`);
	const skipLine = skippedNotes.length > 0 ? ` Skipped: ${skippedNotes.join(", ")}.` : "";

	return (
		<ConfirmSheet
			act={action === "settle" ? `Settle ${live.eligible.length}` : `Archive ${live.eligible.length}`}
			data={{ "data-ascend-bulk-confirm": action }}
			onClose={onClose}
			onConfirm={async (ctx) => {
				// Re-check eligibility at confirmation time so newly working/pinned sessions are never touched.
				const fresh = filterBulkEligibleSessions(
					matchedSessions,
					action,
					shell.triage.of,
					Date.now(),
					shell.sessions.rows,
				);
				if (action === "settle") {
					for (const session of fresh.eligible) {
						shell.triage.set({ session: session.id, settled: true });
					}
					return;
				}
				const loadingParents = parentHolds.filter((hold) => hold?.kind === "loading").length;
				if (loadingParents > 0) {
					throw new Error("Project permissions are still loading. Wait a moment and try archiving again.");
				}
				const moveByParent = new Map<
					WorkspaceId,
					NonNullable<(typeof parentHolds)[number] & { kind: "ready" }>["held"]["can"]["move"]
				>();
				for (const [idx, parent] of parentIds.entries()) {
					const hold = parentHolds[idx];
					if (hold?.kind === "ready" && hold.held.can.move !== undefined) {
						moveByParent.set(parent, hold.held.can.move);
					}
				}
				const unarchivable = fresh.eligible.filter((session) => !moveByParent.has(session.project));
				if (unarchivable.length > 0) {
					throw new Error(
						`Cannot archive ${unarchivable.length} of ${fresh.eligible.length} matching sessions (missing archive permission on their project).`,
					);
				}
				const current = shownSession(shell.spot);
				let closedShown = false;
				for (const session of fresh.eligible) {
					const move = moveByParent.get(session.project);
					if (move === undefined) continue;
					await move.archiveWorkspace({ workspace: session.id, archived: true }, ctx);
					if (current === session.id) closedShown = true;
				}
				if (closedShown) shell.go(HOME);
			}}
			text={
				action === "settle"
					? `Mark ${live.eligible.length} matching sessions as settled (they come back automatically if they answer again).${skipLine}`
					: `Move ${live.eligible.length} matching sessions to Archived (you can restore them anytime from the Archived bucket).${skipLine}`
			}
			title={
				action === "settle"
					? `Settle ${live.eligible.length} sessions?`
					: `Archive ${live.eligible.length} sessions?`
			}
		/>
	);
}

function AcpSection({
	items,
	shell,
}: Props & {
	readonly items: readonly (AcpSessionItem & { readonly state: "waiting" | "failed" | "working" | "quiet" })[];
}) {
	const [open, setOpen] = usePageSlot(SectionOpen, "acp");
	const current = shownAcp(shell.spot, shell.pi);
	return (
		<>
			<button aria-expanded={open} className={styles.group} onClick={() => setOpen(!open)} type="button">
				<ChevronRightIcon />
				<span className={styles.grow}>ACP Agents</span>
				{items.length}
			</button>
			{open
				? items.map((item) => {
						const active = current?.thing === item.id;
						const label = acpHarnessLabel(item.harness);
						return (
							<div className={styles.line} key={item.id}>
								<button
									aria-current={active ? "page" : undefined}
									className={styles.session}
									data-ascend-acp={item.id}
									data-state={item.state}
									onClick={() => shell.go(acpSpot(item.id, item.workspace))}
									type="button"
								>
									<span className={styles.mark}>
										<i className={styles.acpDot} data-status={item.status} />
									</span>
									<span className={styles.names}>
										<span>{item.name}</span>
										<small>
											<span className={styles.acpTag}>
												<SmartToyIcon />
												{label}
											</span>
											{item.model === "" ? "" : ` · ${item.model}`}
										</small>
									</span>
									{item.updatedAt > 0 ? (
										<time>
											<TimeAgo at={item.updatedAt as EpochMs} />
										</time>
									) : null}
								</button>
							</div>
						);
					})
				: null}
		</>
	);
}

function FilterMark() {
	return (
		<svg aria-hidden="true" height="14" viewBox="0 0 14 14" width="14">
			<path
				d="M1.5 3h11M3.5 7h7M5.5 11h3"
				fill="none"
				stroke="currentColor"
				strokeLinecap="round"
				strokeWidth="1.5"
			/>
		</svg>
	);
}

type MultiOption = { readonly id: string; readonly label: string };

/** Compact multi-select popover matching the T3 fork's 2×2 filter grid. */
function MultiSelect({
	placeholder,
	pluralNoun,
	options,
	selected,
	onToggle,
	onClear,
}: {
	readonly placeholder: string;
	readonly pluralNoun: string;
	readonly options: readonly MultiOption[];
	readonly selected: readonly string[];
	readonly onToggle: (id: string) => void;
	readonly onClear: () => void;
}) {
	const popup = usePopup();
	const buttonLabel =
		selected.length === 0
			? placeholder
			: selected.length === 1
				? (options.find((opt) => opt.id === selected[0])?.label ?? `1 ${pluralNoun}`)
				: `${selected.length} ${pluralNoun}`;
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				className={styles.multiTrigger}
				data-active={selected.length > 0 ? "" : undefined}
				disabled={options.length === 0}
			>
				<span>{buttonLabel}</span>
				<span aria-hidden="true" className={styles.caret}>
					▾
				</span>
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" side="bottom" sideOffset={4}>
					<Popover.Popup aria-label={placeholder} className={styles.multiPopup}>
						{selected.length > 0 ? (
							<button className={styles.multiClear} onClick={onClear} type="button">
								Clear ({selected.length})
							</button>
						) : null}
						{options.map((opt) => {
							const checked = selected.includes(opt.id);
							return (
								<button
									aria-pressed={checked}
									className={styles.multiItem}
									data-checked={checked ? "" : undefined}
									key={opt.id}
									onClick={() => onToggle(opt.id)}
									type="button"
								>
									<span className={styles.multiCheck}>{checked ? <CheckIcon /> : null}</span>
									<span>{opt.label}</span>
								</button>
							);
						})}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

/** T3-fork-grade filter panel: status, Last/Older than + custom hrs + presets, 2×2 multi-selects, lenses, bulk Settle/Archive. */
function Filters({
	shell: { sessions, triage, agents, filter, setFilter, setLook },
	by,
	on,
	bulkSettle,
	bulkArchive,
	onSaveLens,
	onAskBulk,
}: Props & {
	readonly by: NonNullable<Look["sections"]>;
	readonly on: number;
	readonly bulkSettle: BulkEligibilityResult<Session>;
	readonly bulkArchive: BulkEligibilityResult<Session>;
	readonly onSaveLens: (name: string) => void;
	readonly onAskBulk: (ask: BulkAsk) => void;
}) {
	const [lensDraft, setLensDraft] = useState("");
	const machines = useMemo(() => [...new Set([...agents.values()].flatMap(({ machine }) => machine ?? []))], [agents]);
	const names = useTargetNames(useMemo(() => ({ workspaces: [], things: machines as never[] }), [machines]));

	const machineOptions: MultiOption[] = machines.map((id) => ({
		id,
		label: names.things.get(id as never)?.name ?? "This device",
	}));
	const projectOptions: MultiOption[] = sessions.projects.map(({ id, name }) => ({ id, label: name }));
	const groupOptions: MultiOption[] = [
		{ id: UNGROUPED_ID, label: "Ungrouped" },
		...triage.groups.map(({ id, name }) => ({ id, label: name })),
	];
	const labelOptions: MultiOption[] = triage.allLabels.map((label) => ({ id: label, label: `#${label}` }));

	const toggleIn = (key: "machines" | "projects" | "groups" | "labels", id: string) => {
		const list = filter[key];
		const next = list.includes(id) ? list.filter((one) => one !== id) : [...list, id];
		setFilter({ ...filter, [key]: next });
	};

	const onCustomHours = (raw: string) => {
		const trimmed = raw.trim();
		setFilter({
			...filter,
			customHours: raw,
			timeWindow: trimmed === "" ? (filter.timeWindow === "custom" ? "all" : filter.timeWindow) : "custom",
		});
	};

	const toggleStatus = (status: Status) => {
		const next = filter.statuses.includes(status)
			? filter.statuses.filter((s) => s !== status)
			: [...filter.statuses, status];
		setFilter({ ...filter, statuses: next });
	};

	return (
		<div className={styles.filterPanel} data-ascend-filter-panel="">
			<div className={styles.statuses}>
				<button
					aria-pressed={filter.statuses.length === 0}
					onClick={() => setFilter({ ...filter, statuses: [] })}
					title="All active sessions (excludes Settled & Archived)"
					type="button"
				>
					All
				</button>
				{STATUSES.map(([key, label]) => (
					<button
						aria-pressed={filter.statuses.includes(key)}
						key={key}
						onClick={() => toggleStatus(key)}
						type="button"
					>
						{label}
					</button>
				))}
			</div>

			{/* Time filter: Row 1 (Last | Older than + custom hrs…), Row 2 (Any | 1h | 6h | 24h | 7d) */}
			<div className={styles.timeBlock} data-ascend-time-filter="">
				<div className={styles.timeRow}>
					<span className={styles.timeIcon}>
						<HistoryIcon />
					</span>
					<div className={styles.dirToggle} data-dim={filter.timeWindow === "all" ? "" : undefined}>
						<button
							aria-pressed={filter.timeDirection === "within"}
							onClick={() => setFilter({ ...filter, timeDirection: "within" })}
							title="Sessions updated within the last N hours"
							type="button"
						>
							Last
						</button>
						<button
							aria-pressed={filter.timeDirection === "older"}
							onClick={() => setFilter({ ...filter, timeDirection: "older" })}
							title="Sessions older than N hours (great for bulk cleanup)"
							type="button"
						>
							Older than
						</button>
					</div>
					<input
						aria-label="Custom duration in hours"
						className={styles.customHrs}
						data-active={filter.timeWindow === "custom" && filter.customHours.trim() !== "" ? "" : undefined}
						onChange={(event) => onCustomHours(event.currentTarget.value)}
						onFocus={() => {
							if (filter.customHours.trim() !== "") setFilter({ ...filter, timeWindow: "custom" });
						}}
						placeholder="hrs…"
						title="Custom duration (e.g. 3, 72, 30m, 3d)"
						type="text"
						value={filter.customHours}
					/>
				</div>
				<div className={styles.timePresets}>
					{TIME_PRESETS.map((preset) => (
						<button
							aria-pressed={filter.timeWindow === preset}
							key={preset}
							onClick={() => setFilter({ ...filter, timeWindow: preset })}
							type="button"
						>
							{preset === "all" ? "Any" : preset}
						</button>
					))}
				</div>
			</div>

			{/* 2×2 Multi-select dropdown grid: Envs / Projects / Groups / Labels */}
			<div className={styles.multiGrid}>
				<MultiSelect
					onClear={() => setFilter({ ...filter, machines: [] })}
					onToggle={(id) => toggleIn("machines", id)}
					options={machineOptions}
					placeholder="All envs"
					pluralNoun="envs"
					selected={filter.machines}
				/>
				<MultiSelect
					onClear={() => setFilter({ ...filter, projects: [] })}
					onToggle={(id) => toggleIn("projects", id)}
					options={projectOptions}
					placeholder="All projects"
					pluralNoun="projects"
					selected={filter.projects}
				/>
				<MultiSelect
					onClear={() => setFilter({ ...filter, groups: [] })}
					onToggle={(id) => toggleIn("groups", id)}
					options={groupOptions}
					placeholder="All groups"
					pluralNoun="groups"
					selected={filter.groups}
				/>
				<MultiSelect
					onClear={() => setFilter({ ...filter, labels: [] })}
					onToggle={(id) => toggleIn("labels", id)}
					options={labelOptions}
					placeholder="All labels"
					pluralNoun="labels"
					selected={filter.labels}
				/>
			</div>

			<label>
				Sections
				<select
					data-ascend-sections=""
					onChange={(event) => setLook({ sections: event.currentTarget.value as typeof by })}
					value={by}
				>
					<option value="none">Newest first</option>
					<option value="project">By project</option>
					<option value="group">By group</option>
				</select>
			</label>

			{on > 0 ? (
				<div className={styles.lensSaveBlock}>
					<div className={styles.lensSaveRow}>
						<input
							aria-label="Save filter as lens"
							className={styles.lensInput}
							onChange={(event) => setLensDraft(event.currentTarget.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter" && lensDraft.trim() !== "") {
									onSaveLens(lensDraft);
									setLensDraft("");
								}
							}}
							placeholder="Save filter as lens…"
							type="text"
							value={lensDraft}
						/>
						<button
							className={styles.lensSaveBtn}
							disabled={lensDraft.trim() === ""}
							onClick={() => {
								if (lensDraft.trim() === "") return;
								onSaveLens(lensDraft);
								setLensDraft("");
							}}
							type="button"
						>
							Save
						</button>
						<button
							className={styles.resetLink}
							onClick={() => setFilter({ ...NO_FILTER, query: filter.query })}
							type="button"
						>
							Reset
						</button>
					</div>

					{bulkSettle.eligible.length > 0 || bulkArchive.eligible.length > 0 ? (
						<div className={styles.bulkBar} data-ascend-bulk-bar="">
							{bulkSettle.eligible.length > 0 ? (
								<button
									className={styles.bulkBtn}
									data-ascend-bulk="settle"
									onClick={() => onAskBulk({ action: "settle", result: bulkSettle })}
									title="Review and settle matching non-pinned, non-working sessions"
									type="button"
								>
									<TaskAltIcon />
									Settle {bulkSettle.eligible.length}
								</button>
							) : null}
							{bulkArchive.eligible.length > 0 ? (
								<button
									className={styles.bulkBtn}
									data-ascend-bulk="archive"
									onClick={() => onAskBulk({ action: "archive", result: bulkArchive })}
									title="Review and archive matching non-pinned, non-working sessions"
									type="button"
								>
									<ArchiveIcon />
									Archive {bulkArchive.eligible.length}
								</button>
							) : null}
						</div>
					) : null}
				</div>
			) : null}
		</div>
	);
}

/** One menu for every Pi session row in `children`. */
export function WithMenu({ shell, children }: Props & { readonly children: ReactNode }) {
	const popup = usePopup();
	const [target, setTarget] = useState<SessionId>();
	const session = shell.sessions.rows.find(({ id }) => id === target);
	return (
		<ContextMenu.Root popup={popup}>
			<ContextMenu.Trigger
				className={styles.menuArea}
				onContextMenuCapture={(event) => {
					const row = (event.target as Element).closest<HTMLElement>("[data-ascend-session]");
					setTarget(row?.dataset.ascendSession as SessionId | undefined);
					if (row === null) event.stopPropagation();
				}}
				render={<div />}
			>
				{children}
			</ContextMenu.Trigger>
			<ContextMenu.Portal>
				<ContextMenu.Positioner>
					<ContextMenu.Popup data-ascend-menu={target}>
						{session === undefined ? null : <SessionItems key={session.id} session={session} shell={shell} />}
					</ContextMenu.Popup>
				</ContextMenu.Positioner>
			</ContextMenu.Portal>
		</ContextMenu.Root>
	);
}

function SessionSection({
	title,
	sectionKey,
	nodes,
	shell,
	now,
}: Props & {
	readonly title: string;
	readonly sectionKey: string;
	readonly nodes: readonly Node<Session>[];
	readonly now: number;
}) {
	const [open, setOpen] = usePageSlot(SectionOpen, sectionKey);
	const category = sectionKey === "pinned" || sectionKey === "working" ? sectionKey : "group";
	return (
		<>
			{title === "" ? null : (
				<button
					aria-expanded={open}
					className={styles.group}
					data-category={category}
					onClick={() => setOpen(!open)}
					type="button"
				>
					<ChevronRightIcon />
					<span className={styles.grow}>{title}</span>
					<span className={styles.groupCount}>{nodes.length}</span>
				</button>
			)}
			{open || title === ""
				? nodes.map((node) => <Tree key={node.session.id} node={node} now={now} shell={shell} />)
				: null}
		</>
	);
}

/** A session over its subagents and nested sessions: closed until pressed, open by itself while a subagent works. */
function Tree({
	node: { session, children },
	shell,
	now,
}: Props & { readonly node: Node<Session>; readonly now: number }) {
	const { agents, spot, triage } = shell;
	const helpers = agents.get(session.id)?.helpers ?? [];
	const [pressed, setPressed] = useState<boolean>();
	const inside = shownSession(spot) === session.id && spot.piece[1] !== undefined;
	const open = pressed ?? (children.length > 0 || inside || helpers.some(({ run }) => run === "busy"));
	const count = helpers.length + children.length;
	return (
		<>
			<Row
				away={isAway(session, triage.of.get(session.id), now)}
				fold={
					count === 0 ? undefined : (
						<button
							aria-expanded={open}
							aria-label={`${count} below ${session.name}`}
							className={styles.fold}
							onClick={() => setPressed(!open)}
							type="button"
						>
							<ChevronRightIcon />
						</button>
					)
				}
				session={session}
				shell={shell}
			/>
			{open && count > 0 ? (
				<div className={styles.below}>
					<Helpers helpers={helpers} session={session} shell={shell} />
					{children.map((child) => (
						<div key={child.id}>
							<Row away={isAway(child, triage.of.get(child.id), now)} session={child} shell={shell} />
							<Helpers helpers={agents.get(child.id)?.helpers ?? []} session={child} shell={shell} />
						</div>
					))}
				</div>
			) : null}
		</>
	);
}

const RUNS = { busy: "Working", failed: "Failed", stopped: "Stopped", idle: "Done" } as const;

function Helpers({
	session,
	helpers,
	shell: { spot, go },
}: Props & { readonly session: Session; readonly helpers: Agent["helpers"] }) {
	const preHold = usePreHold();
	return helpers.map(({ key, name, model, run }) => (
		<button
			aria-current={shownSession(spot) === session.id && spot.piece[1] === key ? "page" : undefined}
			className={styles.helper}
			data-run={run}
			data-ascend-helper={key}
			key={key}
			onClick={() => go(sessionSpot(session.id, key))}
			onPointerDown={(event) => {
				if (event.button === 0) prepareSession(preHold, session.id, session.row, key);
			}}
			title={`${name}: ${RUNS[run]}${model === "" ? "" : `, ${model}`}`}
			type="button"
		>
			<i className={styles.runDot} data-run={run} />
			<span>{name}</span>
			<small>{model.split("/").at(-1)}</small>
		</button>
	));
}

export function Row({
	session,
	shell,
	end,
	action,
	fold,
	away = false,
}: Props & {
	readonly session: Session;
	readonly end?: ReactNode;
	/** Sibling button placed after the row button (never nested inside `<button>`). */
	readonly action?: ReactNode;
	readonly fold?: ReactNode;
	readonly away?: boolean;
}) {
	const { id, row } = session;
	const { triage } = shell;
	const preHold = usePreHold();
	const kept = triage.of.get(id);
	const until = kept?.snoozedUntil ?? 0;
	return (
		<div className={styles.line}>
			{fold}
			<button
				aria-current={shownSession(shell.spot) === id && shell.spot.piece[1] === undefined ? "page" : undefined}
				className={styles.session}
				data-away={away ? "" : undefined}
				data-state={kept?.unread === true ? "ready" : session.state}
				data-ascend-session={id}
				onClick={() => shell.go(sessionSpot(id))}
				onPointerDown={(event) => {
					if (event.button === 0) prepareSession(preHold, id, row);
				}}
				type="button"
			>
				<RowContents session={session} triage={triage} until={until > Date.now() ? until : 0} end={end} />
			</button>
			{action}
		</div>
	);
}

// The outer button tracks the route. Other sessions keep their marks, names, labels and timers.
const RowContents = memo(function RowContents({
	session,
	triage,
	until,
	end,
}: Pick<Shell, "triage"> & { readonly session: Session; readonly until: number; readonly end: ReactNode }) {
	const { id, name, projectName, at, row } = session;
	const kept = triage.of.get(id);
	const group = triage.groups.find((one) => one.id === kept?.group);
	const rowLabels = triage.labelsOf.get(id) ?? [];
	return (
		<>
			<span className={styles.mark}>
				<SessionMark
					reason={reasonOf(row)}
					status={kept?.unread === true && session.state === "quiet" ? "unread" : markOf(row)}
				/>
			</span>
			<span className={styles.names}>
				<span>{name}</span>
				<small>
					{group === undefined ? null : (
						<>
							<i className={styles.groupDot} data-color={group.color} /> {group.name} ·{" "}
						</>
					)}
					{projectName}
				</small>
				{rowLabels.length > 0 ? (
					<span className={styles.labelPills}>
						{rowLabels.slice(0, 3).map((label) => (
							<span className={styles.labelChip} key={label}>
								#{label}
							</span>
						))}
						{rowLabels.length > 3 ? <span className={styles.labelChip}>+{rowLabels.length - 3}</span> : null}
					</span>
				) : null}
			</span>
			{end}
			<time>{until > 0 ? `till ${CLOCK.format(until)}` : <TimeAgo at={at} />}</time>
		</>
	);
});

const CLOCK = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

/** Collapsible Settled category right in the sidebar (collapsed by default, with one-click Unsettle). */
function SettledBucket({ rows, shell }: Props & { readonly rows: readonly Session[] }) {
	const [open, setOpen] = usePageSlot(BucketOpen, "settled");
	if (rows.length === 0) return null;
	return (
		<div className={styles.sidebarBucket} data-ascend-settled-bucket="">
			<button
				aria-expanded={open}
				className={styles.group}
				data-category="settled"
				onClick={() => setOpen(!open)}
				type="button"
			>
				<ChevronRightIcon />
				<span className={styles.grow}>Settled</span>
				<span className={styles.groupCount}>{rows.length}</span>
			</button>
			{open
				? rows.map((session) => (
						<Row
							action={
								<button
									aria-label={`Unsettle ${session.name}`}
									className={styles.inlineRestore}
									onClick={() => shell.triage.set({ session: session.id, settled: false, snoozedUntil: 0 })}
									title="Move back to Open"
									type="button"
								>
									Unsettle
								</button>
							}
							away
							key={session.id}
							session={session}
							shell={shell}
						/>
					))
				: null}
		</div>
	);
}

/** Collapsible Archived category right in the sidebar (collapsed by default, with one-click Restore). */
function ArchivedBucket({ pi }: { readonly pi: WorkspaceId }) {
	const [open, setOpen] = usePageSlot(BucketOpen, "archived");
	const archived = useArchived(pi, { screen: AscendApp });
	const more = useAction();
	if (archived.kind !== "ready" || archived.rows.length === 0) return null;
	return (
		<div className={styles.sidebarBucket} data-ascend-archived-bucket="">
			<button
				aria-expanded={open}
				className={styles.group}
				data-category="archived"
				onClick={() => setOpen(!open)}
				type="button"
			>
				<ChevronRightIcon />
				<span className={styles.grow}>Archived</span>
				<span className={styles.groupCount}>{archived.rows.length}</span>
			</button>
			{open ? (
				<div data-ascend-archived="">
					{archived.rows.map(({ workspace, parent, name }) => (
						<ArchivedRow key={workspace} name={name} parent={parent} workspace={workspace} />
					))}
					{archived.moreAfter ? (
						<button
							className={styles.more}
							disabled={more.pending}
							onClick={() => more.run(archived.more)}
							type="button"
						>
							Older archived
						</button>
					) : null}
				</div>
			) : null}
		</div>
	);
}

/** The archived sessions, each with its way back. Filters by search query and selected projects. */
function Archived({ pi, filter }: { readonly pi: WorkspaceId; readonly filter: Filter }) {
	const archived = useArchived(pi, { screen: AscendApp });
	const more = useAction();
	if (archived.kind === "loading") return null;
	if (archived.kind !== "ready")
		return <ErrorLine text={archived.kind === "failed" ? archived.error : "The archive isn't open to you."} />;
	const queryLower = filter.query.toLowerCase();
	const rows = archived.rows.filter(
		({ name, parent }) =>
			name.toLowerCase().includes(queryLower) && (filter.projects.length === 0 || filter.projects.includes(parent)),
	);
	const hasLiveOnlyFilters =
		filter.groups.length > 0 ||
		filter.labels.length > 0 ||
		filter.machines.length > 0 ||
		filter.vmOnly === true ||
		resolveTimeWindowMs(filter.timeWindow, filter.customHours) !== null;
	return (
		<div className={styles.rows} data-ascend-archived="">
			{hasLiveOnlyFilters ? (
				<p className={styles.quiet}>
					Archived sessions filter by search and project only; time, group, label, and machine filters apply to
					live sessions.
				</p>
			) : null}
			{rows.length === 0 ? <p className={styles.quiet}>Nothing archived.</p> : null}
			{rows.map(({ workspace, parent, name }) => (
				<ArchivedRow key={workspace} name={name} parent={parent} workspace={workspace} />
			))}
			{archived.moreAfter ? (
				<button
					className={styles.more}
					disabled={more.pending}
					onClick={() => more.run(archived.more)}
					type="button"
				>
					Older ones
				</button>
			) : null}
		</div>
	);
}

function ArchivedRow({
	workspace,
	parent,
	name,
}: {
	readonly workspace: WorkspaceId;
	readonly parent: WorkspaceId;
	readonly name: string;
}) {
	const above = useWorkspace(parent, NO_READ);
	const move = above.kind === "ready" ? above.held.can.move : undefined;
	const action = useAction();
	return (
		<div className={styles.archived}>
			<span>{name}</span>
			{move === undefined ? null : (
				<button
					className={styles.more}
					disabled={action.pending}
					onClick={() => action.run((ctx) => move.archiveWorkspace({ workspace, archived: false }, ctx))}
					type="button"
				>
					Restore
				</button>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}
