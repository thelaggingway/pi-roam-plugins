// The unified sidebar session list: native Pi sessions + folded ACP sessions (Antigravity, Mistral Vibe)
// searched and filtered in one small panel. A right click anywhere on a Pi session row opens its triage menu.

import type { EpochMs, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ChevronRightIcon,
	ContextMenu,
	EditIcon,
	ErrorLine,
	SmartToyIcon,
	useAction,
	useArchived,
	usePopup,
	useTargetNames,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { markOf, reasonOf, SessionMark, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { Session } from "../shared/sessions/sessions.ts";
import { type AcpSessionItem, acpHarnessLabel, acpStatusToState } from "./acp-sessions.tsx";
import type { Agent } from "./agents.tsx";
import styles from "./ascend.module.css";
import type { Look } from "./look.ts";
import { acpSpot, sessionSpot, shownAcp, shownSession } from "./route.ts";
import { SessionItems } from "./session-menu.tsx";
import type { Shell } from "./shell.tsx";
import {
	filterAcpSessions,
	filtersOn,
	isAway,
	NO_FILTER,
	type Node,
	STATUSES,
	type Status,
	sectionsOf,
	TIME_WINDOWS,
	type TimeWindow,
} from "./tree.ts";

type Props = { readonly shell: Shell };

const MINUTE = 60_000;

/** The minute, so a snooze that ran out brings its session back by itself. */
function useNow(): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), MINUTE);
		return () => clearInterval(timer);
	}, []);
	return now;
}

export function SessionList({ shell }: Props) {
	const { sessions, acpSessions, triage, agents, fleet, look, filter, setFilter } = shell;
	const [open, setOpen] = useState(false);
	const more = useAction();
	const now = useNow();
	const by = look.sections ?? (look.byProject ? "project" : "none");
	const sections = useMemo(
		() =>
			sectionsOf({
				sessions: sessions.rows,
				triage: triage.of,
				groups: triage.groups,
				labelsOf: triage.labelsOf,
				machineOf: (id) => agents.get(id)?.machine,
				vmMachines: fleet.machineIds,
				filter,
				by,
				now,
			}),
		[sessions.rows, triage.of, triage.groups, triage.labelsOf, agents, fleet.machineIds, filter, by, now],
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
	const on = filtersOn(filter);
	const loadMore = sessions.more;
	const showBottomBuckets =
		filter.status === "open" &&
		filter.window === "all" &&
		filter.query.trim() === "" &&
		filter.project === "" &&
		filter.group === "" &&
		filter.label === "" &&
		filter.machine === "" &&
		filter.vmOnly !== true;
	const totalVisible = sections.length + visibleAcp.length;
	const totalAll = sessions.rows.length + acpSessions.length;
	return (
		<section aria-label="Sessions" className={styles.sessions} data-compact={look.compact ? "" : undefined}>
			<div className={styles.find}>
				<input
					aria-label="Search sessions"
					className={styles.search}
					onChange={(event) => setFilter({ ...filter, query: event.currentTarget.value })}
					placeholder="Search sessions"
					value={filter.query}
				/>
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
			{filter.vmOnly === true ? (
				<div className={styles.activeChipRow}>
					<button
						className={styles.activeFilterChip}
						onClick={() => setFilter({ ...filter, vmOnly: false })}
						type="button"
					>
						InstaBox VMs only ×
					</button>
				</div>
			) : null}
			{open ? <Filters shell={shell} by={by} on={on} /> : null}
			{filter.status === "archived" ? (
				<Archived pi={shell.pi} query={filter.query} />
			) : (
				<WithMenu shell={shell}>
					<div className={styles.rows}>
						{sections.map(({ key, title, nodes }) => (
							<SessionSection key={key} nodes={nodes} now={now} shell={shell} title={title} />
						))}
						{visibleAcp.length > 0 ? <AcpSection items={visibleAcp} shell={shell} /> : null}
						{totalVisible === 0 && !sessions.loading ? (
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
						<ErrorLine text={sessions.error ?? triage.error ?? more.error} />
					</div>
				</WithMenu>
			)}
		</section>
	);
}

function AcpSection({
	items,
	shell,
}: Props & {
	readonly items: readonly (AcpSessionItem & { readonly state: "waiting" | "failed" | "working" | "quiet" })[];
}) {
	const [open, setOpen] = useState(true);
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

/** Status always; a place, group or machine only where there is more than one to choose from. */
function Filters({
	shell: { sessions, triage, agents, filter, setFilter, setLook, ask },
	by,
	on,
}: Props & { readonly by: NonNullable<Look["sections"]>; readonly on: number }) {
	const machines = useMemo(() => [...new Set([...agents.values()].flatMap(({ machine }) => machine ?? []))], [agents]);
	const names = useTargetNames(useMemo(() => ({ workspaces: [], things: machines as never[] }), [machines]));
	const selects = [
		["project", "Project", sessions.projects.map(({ id, name }) => [id as string, name] as const)],
		["group", "Group", triage.groups.map(({ id, name }) => [id, name] as const)],
		["label", "Label", triage.allLabels.map((label) => [label, `#${label}`] as const)],
		["machine", "Machine", machines.map((id) => [id, names.things.get(id as never)?.name ?? "This device"] as const)],
	] as const;
	return (
		<div className={styles.filterPanel} data-ascend-filter-panel="">
			<div className={styles.statuses}>
				{STATUSES.map(([key, label]) => (
					<button
						aria-pressed={filter.status === key}
						key={key}
						onClick={() => setFilter({ ...filter, status: key as Status })}
						type="button"
					>
						{label}
					</button>
				))}
			</div>
			<div className={styles.timeWindows} data-ascend-time-filter="">
				{TIME_WINDOWS.map(([key, label]) => (
					<button
						aria-pressed={filter.window === key}
						key={key}
						onClick={() => setFilter({ ...filter, window: key as TimeWindow })}
						type="button"
					>
						{label}
					</button>
				))}
			</div>
			{selects.map(([key, label, choices]) =>
				choices.length < (key === "group" || key === "label" ? 1 : 2) ? null : (
					<label key={key}>
						{label}
						<select
							data-ascend-filter={key}
							onChange={(event) => setFilter({ ...filter, [key]: event.currentTarget.value })}
							value={filter[key]}
						>
							<option value="">Any</option>
							{choices.map(([id, name]) => (
								<option key={id} value={id}>
									{name}
								</option>
							))}
						</select>
						{key === "group" && filter.group !== "" ? (
							<button
								aria-label="Edit this group"
								className={styles.icon}
								onClick={() => ask({ kind: "group", id: filter.group })}
								type="button"
							>
								<EditIcon />
							</button>
						) : null}
					</label>
				),
			)}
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
			{on === 0 ? null : (
				<button
					className={styles.more}
					onClick={() => setFilter({ ...NO_FILTER, query: filter.query })}
					type="button"
				>
					Clear filters
				</button>
			)}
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
	nodes,
	shell,
	now,
}: Props & { readonly title: string; readonly nodes: readonly Node<Session>[]; readonly now: number }) {
	const [open, setOpen] = useState(true);
	return (
		<>
			{title === "" ? null : (
				<button aria-expanded={open} className={styles.group} onClick={() => setOpen(!open)} type="button">
					<ChevronRightIcon />
					<span className={styles.grow}>{title}</span>
					{nodes.length}
				</button>
			)}
			{open ? nodes.map((node) => <Tree key={node.session.id} node={node} now={now} shell={shell} />) : null}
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
	return helpers.map(({ key, name, model, run }) => (
		<button
			aria-current={shownSession(spot) === session.id && spot.piece[1] === key ? "page" : undefined}
			className={styles.helper}
			data-run={run}
			data-ascend-helper={key}
			key={key}
			onClick={() => go(sessionSpot(session.id, key))}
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
	const { id, name, projectName, at, row } = session;
	const { triage } = shell;
	const kept = triage.of.get(id);
	const group = triage.groups.find((one) => one.id === kept?.group);
	const rowLabels = triage.labelsOf.get(id) ?? [];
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
				type="button"
			>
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
				<time>
					{(kept?.snoozedUntil ?? 0) > Date.now() ? (
						`till ${CLOCK.format(kept?.snoozedUntil)}`
					) : (
						<TimeAgo at={at} />
					)}
				</time>
			</button>
			{action}
		</div>
	);
}

const CLOCK = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

/** Collapsible Settled category right in the sidebar (collapsed by default, with one-click Unsettle). */
function SettledBucket({ rows, shell }: Props & { readonly rows: readonly Session[] }) {
	const [open, setOpen] = useState(false);
	if (rows.length === 0) return null;
	return (
		<div className={styles.sidebarBucket} data-ascend-settled-bucket="">
			<button aria-expanded={open} className={styles.group} onClick={() => setOpen(!open)} type="button">
				<ChevronRightIcon />
				<span className={styles.grow}>Settled</span>
				{rows.length}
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
	const [open, setOpen] = useState(false);
	const archived = useArchived(pi);
	const more = useAction();
	if (archived.kind !== "ready" || archived.rows.length === 0) return null;
	return (
		<div className={styles.sidebarBucket} data-ascend-archived-bucket="">
			<button aria-expanded={open} className={styles.group} onClick={() => setOpen(!open)} type="button">
				<ChevronRightIcon />
				<span className={styles.grow}>Archived</span>
				{archived.rows.length}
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

/** The archived sessions, each with its way back. */
function Archived({ pi, query }: { readonly pi: WorkspaceId; readonly query: string }) {
	const archived = useArchived(pi);
	const more = useAction();
	if (archived.kind === "loading") return null;
	if (archived.kind !== "ready")
		return <ErrorLine text={archived.kind === "failed" ? archived.error : "The archive isn't open to you."} />;
	const rows = archived.rows.filter(({ name }) => name.toLowerCase().includes(query.toLowerCase()));
	return (
		<div className={styles.rows} data-ascend-archived="">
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

const NO_READ = [] as const;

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
