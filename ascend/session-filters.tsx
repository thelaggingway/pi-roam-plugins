// Shared session search, saved lenses, status and scope filters, and confirmed bulk actions.
import { uuidv7, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ArchiveIcon,
	CheckIcon,
	ConfirmSheet,
	ErrorLine,
	HistoryIcon,
	Popover,
	TaskAltIcon,
	useAction,
	useHeldEach,
	usePopup,
	useTargetNames,
} from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { startTransition, useMemo, useOptimistic, useState } from "react";
import type { Session } from "../shared/sessions/sessions.ts";
import styles from "./ascend.module.css";
import { leadingEmoji } from "./leading-emoji.ts";
import { LENSES_MAX, LensesPreference, type SavedLens } from "./lenses.ts";
import type { Look } from "./look.ts";
import { HOME, shownSession } from "./route.ts";
import type { Shell } from "./shell.tsx";
import {
	type BulkEligibilityResult,
	type Filter,
	filterBulkEligibleSessions,
	filtersOn,
	formatTimeFilterChip,
	NO_FILTER,
	resolveTimeWindowMs,
	STATUSES,
	type Status,
	TIME_PRESETS,
	UNGROUPED_ID,
} from "./tree.ts";

type Props = { readonly shell: Shell };
const NO_READ = [] as const;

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

export function SessionFilters({ shell, compact = false }: Props & { readonly compact?: boolean }) {
	const {
		sessions,
		triage,
		look,
		filter,
		setFilter,
		matched: { matchedSessions, now },
	} = shell;
	const by = look.sections ?? "project";
	const popup = usePopup();
	const open = popup.open;
	const on = filtersOn(filter) + Number(filter.query.trim() !== "");
	const [bulkAsk, setBulkAsk] = useState<BulkAsk>();
	const [lenses, saveLenses] = usePreference(LensesPreference);
	const lensAction = useAction();
	const bulkSettle = useMemo(
		() =>
			open || (!compact && on > 0)
				? filterBulkEligibleSessions(matchedSessions, "settle", triage.of, now, sessions.rows)
				: undefined,
		[open, compact, on, matchedSessions, triage.of, now, sessions.rows],
	);
	const bulkArchive = useMemo(
		() => (open ? filterBulkEligibleSessions(matchedSessions, "archive", triage.of, now, sessions.rows) : undefined),
		[open, matchedSessions, triage.of, now, sessions.rows],
	);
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

	const saved =
		lenses.length > 0 ? (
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
		) : null;
	const search = <SessionSearch filter={filter} setFilter={setFilter} />;
	const trigger = (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				aria-label="Filters"
				className={styles.filterButton}
				data-on={on > 0 ? "" : undefined}
				data-ascend-filters={on}
			>
				<FilterMark />
				{on === 0 ? null : on}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" side="bottom" sideOffset={4}>
					<Popover.Popup aria-label="Session filters" className={styles.filterPopup}>
						{compact ? (
							<>
								{search}
								{saved}
							</>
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
						) : null}
						<ErrorLine text={lensAction.error} />
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
	const groupOptionsBar: readonly { readonly value: NonNullable<Look["sections"]>; readonly label: string }[] = [
		{ value: "project", label: "Project" },
		{ value: "environment", label: "Env" },
		{ value: "date", label: "Date" },
		{ value: "none", label: "Recent" },
		...(triage.groups.length > 0 || by === "group" ? [{ value: "group" as const, label: "Group" }] : []),
	];
	return (
		<>
			{compact ? (
				trigger
			) : (
				<>
					<div className={styles.find}>
						{search}
						{trigger}
					</div>
					<fieldset aria-label="Group sessions by" className={styles.groupBar} data-ascend-group-bar="">
						{groupOptionsBar.map((opt) => (
							<button
								aria-pressed={by === opt.value}
								data-ascend-group-by={opt.value}
								key={opt.value}
								onClick={() => shell.setLook({ sections: opt.value })}
								type="button"
							>
								{opt.label}
							</button>
						))}
					</fieldset>
					{saved}
					{!open && bulkSettle ? (
						<ActiveChips
							bulkSettle={bulkSettle}
							filter={filter}
							onAskSettle={() => setBulkAsk({ action: "settle", result: bulkSettle })}
							onReset={() => setFilter(NO_FILTER)}
						/>
					) : null}
				</>
			)}
			{bulkAsk === undefined ? null : (
				<BulkConfirmSheet
					ask={bulkAsk}
					matchedSessions={matchedSessions}
					onClose={() => setBulkAsk(undefined)}
					shell={shell}
				/>
			)}
		</>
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

function badgeLabel(name: string) {
	const { badge, label } = leadingEmoji(name);
	return badge ? (
		<>
			<span aria-hidden="true">{badge}</span> {label}
		</>
	) : (
		name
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
				data-ascend-multi={placeholder}
				data-active={selected.length > 0 ? "" : undefined}
				disabled={options.length === 0}
			>
				<span>{badgeLabel(buttonLabel)}</span>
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
									<span>{badgeLabel(opt.label)}</span>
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
	shell: { sessions, acpSessions, triage, agents, fleet, filter, setFilter, setLook },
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
	const projectMap = new Map<string, string>(sessions.projects.map(({ id, name }) => [id, name]));
	for (const item of acpSessions) {
		if (!projectMap.has(item.workspace)) projectMap.set(item.workspace, item.projectName);
	}
	const projectOptions: MultiOption[] = [...projectMap.entries()].map(([id, label]) => ({ id, label }));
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
						data-ascend-status={key}
						key={key}
						onClick={() => toggleStatus(key)}
						type="button"
					>
						{label}
					</button>
				))}
				{fleet.total > 0 || filter.vmOnly ? (
					<button
						aria-pressed={filter.vmOnly === true}
						onClick={() => setFilter({ ...filter, vmOnly: !filter.vmOnly })}
						type="button"
					>
						InstaBox VMs
					</button>
				) : null}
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
					<option value="project">By project</option>
					<option value="environment">By environment</option>
					<option value="date">By date</option>
					<option value="none">Newest first</option>
					{triage.groups.length > 0 || by === "group" ? <option value="group">By group</option> : null}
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
						<button className={styles.resetLink} onClick={() => setFilter(NO_FILTER)} type="button">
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
