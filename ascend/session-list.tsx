// The unified sidebar list and the single set of matches shared with Ascend views.
import type { EpochMs, SessionId, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	ChevronRightIcon,
	ComputerIcon,
	ContextMenu,
	ErrorLine,
	KeepIcon,
	SmartToyIcon,
	useAction,
	useArchived,
	usePageSlot,
	usePopup,
	usePreHold,
	useTargetNames,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { markOf, reasonOf, SessionMark, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { memo, type ReactNode, useEffect, useMemo, useState } from "react";
import { prepareSession } from "../shared/sessions/ahead.ts";
import type { Session } from "../shared/sessions/sessions.ts";
import { type AcpSessionItem, acpHarnessLabel, acpStatusToState, isAcpAway } from "./acp-sessions.tsx";
import type { Agent } from "./agents.tsx";
import styles from "./ascend.module.css";
import { AscendApp } from "./contract.ts";
import { BucketOpen, SectionOpen, type Threads } from "./contract.web.ts";
import { leadingEmoji } from "./leading-emoji.ts";
import { PullPills, PullProvider } from "./pull-pills.tsx";
import { acpSpot, sessionSpot, shownAcp, shownSession } from "./route.ts";
import { SessionFilters } from "./session-filters.tsx";
import { AcpSessionItems, QuickActions, SessionItems } from "./session-menu.tsx";
import type { Shell } from "./shell.tsx";
import {
	dateBucketOf,
	type Filter,
	filterAcpSessions,
	filtersOn,
	isAway,
	matchedSessionsOf,
	NO_FILTER,
	type Node,
	resolveTimeWindowMs,
	type SectionMode,
	sectionsOf,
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

export function useSessionMatches({
	pi,
	sessions,
	acpSessions,
	triage,
	agents,
	fleet,
	filter,
}: Pick<Shell, "pi" | "sessions" | "acpSessions" | "triage" | "agents" | "fleet" | "filter">) {
	const now = useNow(filter, triage);
	const thisDeviceList = useThings(pi, { kind: ThisDevice });
	const thisDeviceMachineId =
		thisDeviceList.kind === "ready" ? (thisDeviceList.rows[0]?.thing as string | undefined) : undefined;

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
	const visibleAcp = useMemo(
		() =>
			filterAcpSessions(
				acpSessions.map((item) => ({ ...item, state: acpStatusToState(item.status) })),
				filter,
				now,
				triage.of,
				triage.labelsOf,
				thisDeviceMachineId,
			),
		[acpSessions, filter, now, triage.of, triage.labelsOf, thisDeviceMachineId],
	);

	return { matches, matchedSessions, visibleAcp, now };
}

export function viewThreads(shell: Shell): Threads {
	const {
		sessions,
		filter,
		setFilter,
		triage,
		agents,
		matched: { matchedSessions: rows, visibleAcp, now },
	} = shell;
	const archived = filter.statuses.includes("archived");
	return {
		sessions,
		rows,
		filter,
		setFilter,
		triage,
		agents,
		now,
		controls: <SessionFilters shell={shell} compact />,
		other:
			visibleAcp.length || archived ? (
				<div className={styles.otherThreads}>
					{visibleAcp.length ? <AcpSection shell={shell} items={visibleAcp} /> : null}
					{archived ? <Archived pi={shell.pi} filter={filter} /> : null}
				</div>
			) : null,
	};
}

type UnifiedEntry =
	| { readonly kind: "pi"; readonly node: Node<Session>; readonly at: number }
	| { readonly kind: "acp"; readonly item: AcpSessionItem; readonly at: number };

type UnifiedSection = {
	readonly key: string;
	readonly title: string;
	readonly entries: readonly UnifiedEntry[];
};

export function SessionList({ shell, grouped }: Props & { grouped: ReadonlySet<string> }) {
	const {
		sessions,
		acpSessions,
		triage,
		agents,
		fleet,
		look,
		filter,
		setFilter,
		go,
		matched: { matches, matchedSessions: allPi, visibleAcp: allAcp, now },
	} = shell;
	const preHold = usePreHold();
	const more = useAction();
	const by: SectionMode = look.sections ?? "project";
	const on = filtersOn(filter);
	const thisDeviceList = useThings(shell.pi, { kind: ThisDevice });
	const thisDeviceId =
		thisDeviceList.kind === "ready" ? (thisDeviceList.rows[0]?.thing as string | undefined) : undefined;
	const machineIds = useMemo(
		() => [...new Set([...agents.values()].flatMap(({ machine }) => machine ?? []))],
		[agents],
	);
	const machineNames = useTargetNames(
		useMemo(() => ({ workspaces: [], things: machineIds as never[] }), [machineIds]),
	);
	const fleetByMachine = useMemo(
		() => new Map<string, Shell["fleet"]["boxes"][number]>(fleet.boxes.map((box) => [box.id as string, box])),
		[fleet.boxes],
	);
	const machineLabelOf = useMemo(
		() => (machineId: string | undefined) => {
			if (!machineId || machineId === thisDeviceId) return "Host";
			const vm = fleetByMachine.get(machineId);
			if (vm !== undefined) return `VM · ${vm.name}`;
			return machineNames.things.get(machineId as never)?.name ?? "Remote host";
		},
		[thisDeviceId, fleetByMachine, machineNames.things],
	);
	// Search and explicit filters always find grouped workers; never conceal pending prompts or failures.
	const hide = on === 0 && !filter.query.trim() && grouped.size > 0;
	const matchedSessions = useMemo(
		() =>
			hide
				? allPi.filter((row) => !grouped.has(row.id) || row.state === "waiting" || row.state === "failed")
				: allPi,
		[hide, allPi, grouped],
	);
	const visibleAcp = useMemo(
		() => (hide ? allAcp.filter((row) => !grouped.has(row.id) || !["idle", "running"].includes(row.status)) : allAcp),
		[hide, allAcp, grouped],
	);
	const sections = useMemo(
		() =>
			sectionsOf(
				{
					...matches,
					machineOf: (id) => agents.get(id)?.machine,
					machineLabelOf,
					by,
					groups: triage.groups,
				},
				matchedSessions,
			),
		[matches, agents, machineLabelOf, by, triage.groups, matchedSessions],
	);
	const unifiedSections = useMemo((): UnifiedSection[] => {
		const map = new Map<string, { title: string; entries: UnifiedEntry[] }>();
		for (const section of sections) {
			map.set(section.key, {
				title: section.title,
				entries: section.nodes.map((node) => ({ kind: "pi", node, at: node.session.at })),
			});
		}
		const groupOf = new Map(triage.groups.map((g) => [g.id, g]));
		const promoteAttention = filter.statuses.length === 0;
		for (const item of visibleAcp) {
			const id = item.id as unknown as SessionId;
			const kept = triage.of.get(id);
			const state = acpStatusToState(item.status);
			let key: string;
			let title: string;
			if (kept?.pinned === true) {
				key = "pinned";
				title = "Pinned";
			} else if (promoteAttention && (state === "waiting" || state === "failed")) {
				key = "needs";
				title = "Needs you";
			} else if (state === "working") {
				key = "working";
				title = "Working";
			} else if (by === "none") {
				key = "rest";
				title = "Recent";
			} else if (by === "date") {
				const bucket = dateBucketOf(item.updatedAt, now);
				key = bucket.key;
				title = bucket.title;
			} else if (by === "environment") {
				key = `env:${thisDeviceId ?? "local"}`;
				title = "Host";
			} else if (by === "project") {
				key = `project:${item.workspace}`;
				title = item.workspace === shell.pi ? "No project" : item.projectName || "Project";
			} else {
				const grp = groupOf.get(kept?.group ?? "");
				key = `group:${grp?.id ?? ""}`;
				title = grp?.name ?? "No group";
			}
			let bucket = map.get(key);
			if (!bucket) {
				bucket = { title, entries: [] };
				map.set(key, bucket);
			}
			bucket.entries.push({ kind: "acp", item, at: item.updatedAt });
		}
		const hasTop = map.has("needs") || map.has("pinned") || map.has("working");
		const restBucket = map.get("rest");
		if (restBucket) restBucket.title = hasTop ? "Recent" : "";

		const priority = ["needs", "pinned", "working"];
		const dateOrder = ["date:today", "date:yesterday", "date:week", "date:older"];
		const remaining = [...map.keys()].filter((k) => !priority.includes(k));
		if (by === "date") {
			remaining.sort((a, b) => dateOrder.indexOf(a) - dateOrder.indexOf(b));
		} else if (by === "project") {
			remaining.sort((a, b) => {
				const ta = map.get(a)?.title ?? "";
				const tb = map.get(b)?.title ?? "";
				if (ta === "No project" && tb !== "No project") return 1;
				if (tb === "No project" && ta !== "No project") return -1;
				return 0;
			});
		}
		const orderedKeys = [...priority.filter((k) => map.has(k)), ...remaining];
		return orderedKeys
			.map((key) => {
				const bucket = map.get(key)!;
				bucket.entries.sort((a, b) => b.at - a.at);
				return { key, title: bucket.title, entries: bucket.entries };
			})
			.filter((section) => section.entries.length > 0);
	}, [sections, visibleAcp, triage.groups, triage.of, by, shell.pi, filter.statuses.length, now, thisDeviceId]);
	const settledRows = useMemo(
		() => sessions.rows.filter((session) => isAway(session, triage.of.get(session.id), now)),
		[sessions.rows, triage.of, now],
	);
	const settledAcp = useMemo(
		() => acpSessions.filter((item) => isAcpAway(item, triage.of.get(item.id), now)),
		[acpSessions, triage.of, now],
	);
	const liveWaitingPi = useMemo(
		() => sessions.rows.filter((s) => s.state === "waiting" || s.state === "failed"),
		[sessions.rows],
	);
	const liveWaitingAcp = useMemo(
		() =>
			acpSessions.filter((item) => {
				const s = acpStatusToState(item.status);
				return s === "waiting" || s === "failed";
			}),
		[acpSessions],
	);
	const liveWaitingCount = liveWaitingPi.length + liveWaitingAcp.length;
	const liveWorkingCount = useMemo(
		() =>
			sessions.rows.filter((s) => s.state === "working").length +
			acpSessions.filter((item) => item.status === "running").length,
		[sessions.rows, acpSessions],
	);
	const loadMore = sessions.more;
	const showBottomBuckets = on === 0 && filter.query.trim() === "";
	const totalVisible = unifiedSections.length;
	const totalAll = sessions.rows.length + acpSessions.length;

	return (
		<section aria-label="Sessions" className={styles.sessions} data-compact={look.compact ? "" : undefined}>
			<SessionFilters shell={shell} />
			{liveWaitingCount > 0 || liveWorkingCount > 0 ? (
				<div className={styles.pulseStrip} data-ascend-pulse="">
					{liveWaitingCount > 0 ? (
						<button
							className={styles.pulseWait}
							onPointerDown={(event) => {
								if (event.button === 0 && liveWaitingPi[0]) {
									prepareSession(preHold, liveWaitingPi[0].id, liveWaitingPi[0].row);
								}
							}}
							onClick={() => {
								if (liveWaitingPi[0]) go(sessionSpot(liveWaitingPi[0].id));
								else if (liveWaitingAcp[0]) go(acpSpot(liveWaitingAcp[0].id, liveWaitingAcp[0].workspace));
							}}
							title="Jump to next session waiting on you (Alt+J)"
							type="button"
						>
							<i className={styles.pulseDot} data-tone="wait" />
							{liveWaitingCount} need you
						</button>
					) : null}
					{liveWorkingCount > 0 ? (
						<button
							aria-pressed={filter.statuses.length === 1 && filter.statuses[0] === "working"}
							className={styles.pulseWork}
							onClick={() =>
								setFilter({
									...filter,
									statuses:
										filter.statuses.length === 1 && filter.statuses[0] === "working" ? [] : ["working"],
								})
							}
							title="Filter to working sessions"
							type="button"
						>
							<i className={styles.pulseDot} data-tone="live" />
							{liveWorkingCount} working
						</button>
					) : null}
				</div>
			) : null}
			{filter.statuses.length === 1 && filter.statuses[0] === "archived" ? (
				<Archived filter={filter} pi={shell.pi} />
			) : (
				<PullProvider sessions={sessions.rows}>
					<WithMenu shell={shell}>
						<div className={styles.rows}>
							{unifiedSections.map(({ key, title, entries }) => (
								<SessionSection
									by={by}
									entries={entries}
									fleetByMachine={fleetByMachine}
									key={key}
									machineLabelOf={machineLabelOf}
									now={now}
									sectionKey={key}
									shell={shell}
									thisDeviceId={thisDeviceId}
									title={title}
								/>
							))}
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
							{showBottomBuckets ? (
								<SettledBucket acpRows={settledAcp} rows={settledRows} shell={shell} />
							) : null}
							{showBottomBuckets ? <ArchivedBucket pi={shell.pi} /> : null}
							<ErrorLine text={sessions.error ?? triage.error ?? more.error} />
						</div>
					</WithMenu>
				</PullProvider>
			)}
		</section>
	);
}

function AcpRow({
	item,
	shell,
	away = false,
	by,
}: Props & {
	readonly item: AcpSessionItem;
	readonly away?: boolean;
	readonly by?: SectionMode;
}) {
	const current = shownAcp(shell.spot, shell.pi);
	const active = current?.thing === item.id;
	const label = acpHarnessLabel(item.harness);
	const state = acpStatusToState(item.status);
	const id = item.id as unknown as SessionId;
	const { triage } = shell;
	const kept = triage.of.get(id);
	const until = kept?.snoozedUntil ?? 0;
	const snoozed = until > Date.now();
	const group = triage.groups.find((one) => one.id === kept?.group);
	const showProject = by !== "project" && item.workspace !== shell.pi;
	const project = showProject ? leadingEmoji(item.projectName) : undefined;
	return (
		<div className={styles.line}>
			<button
				aria-current={active ? "page" : undefined}
				className={styles.session}
				data-ascend-acp={item.id}
				data-away={away ? "" : undefined}
				data-state={state}
				onClick={() => shell.go(acpSpot(item.id, item.workspace))}
				type="button"
			>
				<span className={styles.mark}>
					<i className={styles.acpDot} data-status={item.status} />
				</span>
				<span className={styles.names}>
					<span>
						{kept?.pinned === true ? <KeepIcon /> : null} {item.name}
					</span>
					<small>
						{state === "waiting" || state === "failed" ? (
							<span className={styles.rowCue} data-tone={state === "failed" ? "fail" : "wait"}>
								{state === "failed" ? "Failed" : "Needs you"}
							</span>
						) : null}
						{group === undefined || by === "group" ? null : (
							<>
								<i className={styles.groupDot} data-color={group.color} /> {group.name} ·{" "}
							</>
						)}
						{project === undefined ? null : (
							<>
								{project.badge ? `${project.badge} ` : ""}
								{project.label} ·{" "}
							</>
						)}
						<span className={styles.acpTag}>
							<SmartToyIcon />
							{label}
						</span>
					</small>
				</span>
				{snoozed ? (
					<time>{`till ${CLOCK.format(until)}`}</time>
				) : item.updatedAt > 0 ? (
					<time>
						<TimeAgo at={item.updatedAt as EpochMs} />
					</time>
				) : null}
			</button>
			<QuickActions
				id={id}
				set={triage.set}
				settled={away && !snoozed}
				snoozed={snoozed}
				working={state === "working"}
			/>
		</div>
	);
}

function AcpSection({
	items,
	shell,
}: Props & {
	readonly items: readonly (AcpSessionItem & { readonly state: "waiting" | "failed" | "working" | "quiet" })[];
}) {
	const [open, setOpen] = usePageSlot(SectionOpen, "acp");
	return (
		<>
			<button aria-expanded={open} className={styles.group} onClick={() => setOpen(!open)} type="button">
				<ChevronRightIcon />
				<span className={styles.grow}>ACP Agents</span>
				<span className={styles.groupCount}>{items.length}</span>
			</button>
			{open ? items.map((item) => <AcpRow item={item} key={item.id} shell={shell} />) : null}
		</>
	);
}

/** One menu for every Pi and ACP session row in `children`. */
export function WithMenu({ shell, children }: Props & { readonly children: ReactNode }) {
	const popup = usePopup();
	const [target, setTarget] = useState<
		{ readonly kind: "pi"; readonly id: SessionId } | { readonly kind: "acp"; readonly id: ThingId }
	>();
	const session = target?.kind === "pi" ? shell.sessions.rows.find(({ id }) => id === target.id) : undefined;
	const acpItem = target?.kind === "acp" ? shell.acpSessions.find(({ id }) => id === target.id) : undefined;
	// Base UI opens touch menus from touchstart, without a native contextmenu event.
	const selectRow = (el: Element) => {
		const piRow = el.closest<HTMLElement>("[data-ascend-session]");
		if (piRow?.dataset.ascendSession) {
			setTarget({ kind: "pi", id: piRow.dataset.ascendSession as SessionId });
			return true;
		}
		const acpRow = el.closest<HTMLElement>("[data-ascend-acp]");
		if (acpRow?.dataset.ascendAcp) {
			setTarget({ kind: "acp", id: acpRow.dataset.ascendAcp as ThingId });
			return true;
		}
		setTarget(undefined);
		return false;
	};
	return (
		<ContextMenu.Root popup={popup}>
			<ContextMenu.Trigger
				className={styles.menuArea}
				onTouchStartCapture={(event) => {
					if (!selectRow(event.target as Element)) event.stopPropagation();
				}}
				onContextMenuCapture={(event) => {
					if (!selectRow(event.target as Element)) event.stopPropagation();
				}}
				render={<div />}
			>
				{children}
			</ContextMenu.Trigger>
			<ContextMenu.Portal>
				<ContextMenu.Positioner>
					<ContextMenu.Popup className={styles.threadMenu} data-ascend-menu={target?.id}>
						{session !== undefined ? (
							<SessionItems key={session.id} session={session} shell={shell} />
						) : acpItem !== undefined ? (
							<AcpSessionItems item={acpItem} key={acpItem.id} shell={shell} />
						) : null}
					</ContextMenu.Popup>
				</ContextMenu.Positioner>
			</ContextMenu.Portal>
		</ContextMenu.Root>
	);
}

function SessionSection({
	title,
	sectionKey,
	entries,
	shell,
	now,
	by,
	thisDeviceId,
	fleetByMachine,
	machineLabelOf,
}: Props & {
	readonly title: string;
	readonly sectionKey: string;
	readonly entries: readonly UnifiedEntry[];
	readonly now: number;
	readonly by: SectionMode;
	readonly thisDeviceId: string | undefined;
	readonly fleetByMachine: ReadonlyMap<string, Shell["fleet"]["boxes"][number]>;
	readonly machineLabelOf: (machineId: string | undefined) => string;
}) {
	const [open, setOpen] = usePageSlot(SectionOpen, sectionKey);
	const project = sectionKey.startsWith("project:") ? leadingEmoji(title) : undefined;
	const category =
		sectionKey === "needs" || sectionKey === "pinned" || sectionKey === "working" ? sectionKey : "group";
	const envId = sectionKey.startsWith("env:") ? sectionKey.slice(4) : undefined;
	const envBox = envId ? fleetByMachine.get(envId) : undefined;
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
					{project?.badge ? <span>{project.badge}</span> : null}
					{envBox !== undefined ? (
						<i
							className={styles.envDot}
							data-state={envBox.cloudState === "running" || envBox.status === "ready" ? "live" : "paused"}
						/>
					) : null}
					<span className={styles.grow}>{project?.label ?? title}</span>
					<span className={styles.groupCount}>{entries.length}</span>
				</button>
			)}
			{open || title === ""
				? entries.map((entry) =>
						entry.kind === "pi" ? (
							<Tree
								by={by}
								fleetByMachine={fleetByMachine}
								key={entry.node.session.id}
								machineLabelOf={machineLabelOf}
								node={entry.node}
								now={now}
								shell={shell}
								thisDeviceId={thisDeviceId}
							/>
						) : (
							<AcpRow by={by} item={entry.item} key={entry.item.id} shell={shell} />
						),
					)
				: null}
		</>
	);
}

/** A session over its subagents and nested sessions: closed until pressed, open by itself while a subagent works. */
function Tree({
	node: { session, children },
	shell,
	now,
	by,
	thisDeviceId,
	fleetByMachine,
	machineLabelOf,
}: Props & {
	readonly node: Node<Session>;
	readonly now: number;
	readonly by?: SectionMode;
	readonly thisDeviceId?: string;
	readonly fleetByMachine?: ReadonlyMap<string, Shell["fleet"]["boxes"][number]>;
	readonly machineLabelOf?: (machineId: string | undefined) => string;
}) {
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
				by={by}
				fleetByMachine={fleetByMachine}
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
				machineLabelOf={machineLabelOf}
				session={session}
				shell={shell}
				thisDeviceId={thisDeviceId}
			/>
			{open && count > 0 ? (
				<div className={styles.below}>
					<Helpers helpers={helpers} session={session} shell={shell} />
					{children.map((child) => (
						<div key={child.id}>
							<Row
								away={isAway(child, triage.of.get(child.id), now)}
								by={by}
								fleetByMachine={fleetByMachine}
								machineLabelOf={machineLabelOf}
								session={child}
								shell={shell}
								thisDeviceId={thisDeviceId}
							/>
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
	fold,
	away = false,
	by,
	thisDeviceId,
	fleetByMachine,
	machineLabelOf,
}: Props & {
	readonly session: Session;
	readonly end?: ReactNode;
	readonly fold?: ReactNode;
	readonly away?: boolean;
	readonly by?: SectionMode;
	readonly thisDeviceId?: string;
	readonly fleetByMachine?: ReadonlyMap<string, Shell["fleet"]["boxes"][number]>;
	readonly machineLabelOf?: (machineId: string | undefined) => string;
}) {
	const { id, row } = session;
	const { triage, agents } = shell;
	const preHold = usePreHold();
	const kept = triage.of.get(id);
	const until = kept?.snoozedUntil ?? 0;
	const snoozed = until > Date.now();
	const machineId = agents.get(id)?.machine;
	const isRemote = machineId !== undefined && machineId !== thisDeviceId;
	const envBox = machineId ? fleetByMachine?.get(machineId) : undefined;
	const envName = isRemote ? (machineLabelOf ? machineLabelOf(machineId) : envBox?.name) : undefined;
	const envLive = envBox ? envBox.cloudState === "running" || envBox.status === "ready" : undefined;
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
				<RowContents
					by={by}
					end={end}
					envLive={envLive}
					envName={envName}
					pi={shell.pi}
					session={session}
					triage={triage}
					until={snoozed ? until : 0}
				/>
			</button>
			<QuickActions
				id={id}
				set={triage.set}
				working={session.state === "working"}
				snoozed={snoozed}
				settled={away && !snoozed}
			/>
			<PullPills session={id} />
		</div>
	);
}

// The outer button tracks the route. Other sessions keep their marks, names, environment cues and timers.
const RowContents = memo(function RowContents({
	pi,
	session,
	triage,
	until,
	end,
	by,
	envName,
	envLive,
}: Pick<Shell, "pi" | "triage"> & {
	readonly session: Session;
	readonly until: number;
	readonly end: ReactNode;
	readonly by?: SectionMode;
	readonly envName?: string;
	readonly envLive?: boolean;
}) {
	const { id, name, project: projectId, projectName, at, row, state } = session;
	const hasProject = by !== "project" && projectId !== pi && projectName !== "" && projectName !== "No project";
	const project = hasProject ? leadingEmoji(projectName) : undefined;
	const kept = triage.of.get(id);
	const badge = state === "quiet" && !kept?.unread ? project?.badge : undefined;
	const group = by !== "group" ? triage.groups.find((one) => one.id === kept?.group) : undefined;
	const showEnv = by !== "environment" && envName !== undefined && envName !== "";
	const showCue = state === "waiting" || state === "failed";
	const showMeta = showCue || group !== undefined || hasProject || showEnv;
	return (
		<>
			<span className={styles.mark} data-badge={badge ? "" : undefined}>
				{badge ? (
					badge
				) : (
					<SessionMark
						reason={reasonOf(row)}
						status={kept?.unread === true && state === "quiet" ? "unread" : markOf(row)}
					/>
				)}
			</span>
			<span className={styles.names}>
				<span>{name}</span>
				{showMeta ? (
					<small className={styles.rowMeta}>
						{showCue ? (
							<span className={styles.rowCue} data-tone={state === "failed" ? "fail" : "wait"}>
								{state === "failed" ? "Failed" : "Needs you"}
							</span>
						) : null}
						{group === undefined ? null : (
							<span>
								<i className={styles.groupDot} data-color={group.color} /> {group.name}
							</span>
						)}
						{hasProject ? <span>{badge ? project?.label : projectName}</span> : null}
						{showEnv ? (
							<span className={styles.envTag} title={`Environment: ${envName}`}>
								{envLive !== undefined ? (
									<i className={styles.envDot} data-state={envLive ? "live" : "paused"} />
								) : (
									<ComputerIcon />
								)}
								{envName}
							</span>
						) : null}
					</small>
				) : null}
			</span>
			{end}
			<time>{until > 0 ? `till ${CLOCK.format(until)}` : <TimeAgo at={at} />}</time>
		</>
	);
});

const CLOCK = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

/** Collapsible Settled category right in the sidebar (collapsed by default, with one-click Unsettle). */
function SettledBucket({
	rows,
	acpRows = [],
	shell,
}: Props & { readonly rows: readonly Session[]; readonly acpRows?: readonly AcpSessionItem[] }) {
	const [open, setOpen] = usePageSlot(BucketOpen, "settled");
	const total = rows.length + acpRows.length;
	if (total === 0) return null;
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
				<span className={styles.groupCount}>{total}</span>
			</button>
			{open ? (
				<>
					{rows.map((session) => (
						<Row away key={session.id} session={session} shell={shell} />
					))}
					{acpRows.map((item) => (
						<AcpRow away item={item} key={item.id} shell={shell} />
					))}
				</>
			) : null}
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
