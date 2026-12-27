// Ascend Home: clean composer (native Pi + Architecture-C ACP launch tabs), compact T3-style Activity strip
// (Ready for review / Working / All recent with 6h | 24h | 3d | All window), Spaces (Groups or Projects) cards,
// and an optional stale-idle "Review and settle" nudge banner.

import { Button } from "@earendil-works/elanor-react";
import {
	type EpochMs,
	PI_WORKSPACE,
	type SessionId,
	sessionOf,
	type ThingId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AutoAwesomeIcon,
	CheckIcon,
	ComputerIcon,
	ConfirmSheet,
	ErrorLine,
	LayersIcon,
	PageConnection,
	SmartToyIcon,
	useAction,
	useHeld,
	useMe,
	usePreHold,
	useRegistry,
	useRolePlaces,
	useTargetNames,
	useThing,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { StartComposer } from "@earendil-works/pi-roam/v1/web/coding";
import { firstOffered, ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { markOf, reasonOf, SessionMark, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { maxPrompt } from "../acp/attachments.ts";
import { AcpSessionKind } from "../acp/contract.ts";
import {
	INSTABOX_SIZE_PRESETS,
	INSTABOX_TEMPLATE_PRESETS,
	type InstaboxMachineId,
	type InstaboxMachineInput,
	InstaboxMachineKind,
} from "../fleet-instabox/contract.ts";
import { InstaboxController } from "../fleet-instabox/own.ts";
import { type AcpLaunchPick, type AcpPickerBridge, AcpPickerBridgeContext } from "../shared/acp-bridge.ts";
import { BrowsableFolderInput } from "../shared/folder-picker.tsx";
import { prepareSession } from "../shared/sessions/ahead.ts";
import type { Session } from "../shared/sessions/sessions.ts";
import { type AcpSessionItem, acpHarnessLabel, acpStatusToState, isAcpAway } from "./acp-sessions.tsx";
import styles from "./ascend.module.css";
import type { SessionGroup } from "./contract.ts";
import type { FleetBox } from "./fleet-status.tsx";
import { boxProblem, type Placement, privatePlacement, validRepo } from "./instabox-placement.ts";
import { leadingEmoji } from "./leading-emoji.ts";
import { type Look, sanitizeWallpaperUrl } from "./look.ts";
import { acpSpot, sessionSpot } from "./route.ts";
import type { Shell } from "./shell.tsx";
import { filterBulkEligibleSessions, isAway, NO_FILTER } from "./tree.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const COLLAPSED_ROWS = 6;

type HomeTab = "review" | "working" | "recent";
type HomeWindow = "6h" | "24h" | "3d" | "all";

const HOME_WINDOWS: readonly { readonly value: HomeWindow; readonly label: string; readonly ms: number | null }[] = [
	{ value: "6h", label: "6h", ms: 6 * HOUR },
	{ value: "24h", label: "24h", ms: DAY },
	{ value: "3d", label: "3d", ms: 3 * DAY },
	{ value: "all", label: "All", ms: null },
];

const GROUP_COLOR_HEX: Record<SessionGroup["color"], string> = {
	gray: "#64748b",
	red: "#dc2626",
	orange: "#d97706",
	green: "#059669",
	blue: "#2563eb",
	violet: "#7c3aed",
};

const PROJECT_PALETTE = Object.values(GROUP_COLOR_HEX);

/** Deterministic color per project id so card colors never shift when activity reorders projects. */
function stableProjectColor(id: string): string {
	let hash = 0;
	for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
	return PROJECT_PALETTE[hash % PROJECT_PALETTE.length] ?? "#2563eb";
}

type ActivityRow =
	| {
			readonly kind: "pi";
			readonly key: string;
			readonly title: string;
			readonly meta: string;
			readonly at: number;
			readonly state: Session["state"];
			readonly unread: boolean;
			readonly session: Session;
	  }
	| {
			readonly kind: "acp";
			readonly key: string;
			readonly title: string;
			readonly meta: string;
			readonly at: number;
			readonly state: "waiting" | "failed" | "working" | "quiet";
			readonly unread: false;
			readonly item: AcpSessionItem;
	  };

type SpaceTile = {
	readonly kind: "group" | "project";
	readonly id: string;
	readonly name: string;
	readonly color: string;
	readonly needsCount: number;
	readonly workingCount: number;
	readonly totalCount: number;
};

export function Wallpaper({ look }: { readonly look: Look }) {
	const url = sanitizeWallpaperUrl(look.wallpaperUrl);
	if (url === "") return null;
	const opacity = (look.wallpaperOpacity ?? 18) / 100;
	const blur = look.wallpaperBlur ?? 4;
	return (
		<div
			aria-hidden="true"
			className={styles.wallpaper}
			style={{
				backgroundImage: `url("${url}")`,
				opacity,
				filter: blur > 0 ? `blur(${blur}px)` : undefined,
			}}
		/>
	);
}

export function Home({ shell }: { readonly shell: Shell }) {
	const preHold = usePreHold();
	const { sessions, acpSessions, agents, look, go, pi, triage, views, setFilter, ask } = shell;
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(timer);
	}, []);
	const [homeWindow, setHomeWindow] = useState<HomeWindow>("6h");
	const [tab, setTab] = useState<HomeTab | undefined>();
	const [showAllRows, setShowAllRows] = useState(false);
	const [showAllSpaces, setShowAllSpaces] = useState(false);
	const [confirmSweep, setConfirmSweep] = useState(false);
	const activePi = useMemo(
		() =>
			sessions.rows.filter(
				(session) => session.id !== triage.smartEngineId && !isAway(session, triage.of.get(session.id), now),
			),
		[sessions.rows, triage.of, triage.smartEngineId, now],
	);
	const activeAcp = useMemo(
		() => acpSessions.filter((item) => !isAcpAway(item, triage.of.get(item.id), now)),
		[acpSessions, triage.of, now],
	);

	const waiting =
		activePi.filter(({ state }) => state === "waiting" || state === "failed").length +
		activeAcp.filter(({ status }) => {
			const s = acpStatusToState(status);
			return s === "waiting" || s === "failed";
		}).length;
	const working =
		activePi.filter(({ state }) => state === "working").length +
		activeAcp.filter(({ status }) => status === "running").length;
	const hasFeed = views.some((v) => v.id === "feed");

	const windowMs = HOME_WINDOWS.find((w) => w.value === homeWindow)?.ms ?? null;

	const machineIds = useMemo(
		() => [...new Set([...agents.values()].flatMap(({ machine }) => machine ?? []))],
		[agents],
	);
	const targetNames = useTargetNames(useMemo(() => ({ workspaces: [], things: machineIds as never[] }), [machineIds]));

	const allActivity = useMemo<ActivityRow[]>(() => {
		const list: ActivityRow[] = [];
		for (const session of activePi) {
			const kept = triage.of.get(session.id);
			const machineId = agents.get(session.id)?.machine;
			const machineName = machineId === undefined ? undefined : targetNames.things.get(machineId as never)?.name;
			const metaParts = [session.projectName];
			if (machineName !== undefined && machineName !== "") metaParts.push(machineName);
			list.push({
				kind: "pi",
				key: `pi:${session.id}`,
				title: session.name,
				meta: metaParts.join(" · "),
				at: session.at,
				state: session.state,
				unread: kept?.unread === true,
				session,
			});
		}
		for (const item of activeAcp) {
			const state = acpStatusToState(item.status);
			const metaParts = [acpHarnessLabel(item.harness), item.model || "ACP"];
			if (item.workspace !== pi) metaParts.push(item.projectName);
			list.push({
				kind: "acp",
				key: `acp:${item.id}`,
				title: item.name,
				meta: metaParts.join(" · "),
				at: item.updatedAt,
				state,
				unread: false,
				item,
			});
		}
		list.sort((a, b) => b.at - a.at);
		return list;
	}, [activePi, activeAcp, triage.of, agents, targetNames.things, pi]);

	const recentRows = useMemo(
		() => allActivity.filter((row) => windowMs === null || row.state === "working" || now - row.at <= windowMs),
		[allActivity, windowMs, now],
	);
	const workingRows = useMemo(() => recentRows.filter((row) => row.state === "working"), [recentRows]);
	const reviewRows = useMemo(
		() =>
			recentRows.filter(
				(row) => row.state === "waiting" || row.state === "failed" || row.state === "ready" || row.unread,
			),
		[recentRows],
	);

	const activeTab: HomeTab = tab ?? (workingRows.length > 0 ? "working" : reviewRows.length > 0 ? "review" : "recent");
	const shownRows = activeTab === "working" ? workingRows : activeTab === "review" ? reviewRows : recentRows;
	const visibleRows = showAllRows ? shownRows : shownRows.slice(0, COLLAPSED_ROWS);

	// Spaces: show user's Groups when any exist; otherwise summarize active Projects.
	const spaceStats = useMemo<SpaceTile[]>(() => {
		if (triage.groups.length > 0) {
			const stats = triage.groups.map((group): SpaceTile => {
				let needsCount = 0;
				let workingCount = 0;
				let totalCount = 0;
				for (const session of activePi) {
					if (triage.of.get(session.id)?.group !== group.id) continue;
					totalCount++;
					if (session.state === "working") workingCount++;
					if (session.state === "waiting" || session.state === "failed") needsCount++;
				}
				for (const item of activeAcp) {
					if (triage.of.get(item.id)?.group !== group.id) continue;
					const state = acpStatusToState(item.status);
					totalCount++;
					if (state === "working") workingCount++;
					if (state === "waiting" || state === "failed") needsCount++;
				}
				return {
					kind: "group",
					id: group.id,
					name: group.name,
					color: GROUP_COLOR_HEX[group.color],
					needsCount,
					workingCount,
					totalCount,
				};
			});
			stats.sort(
				(a, b) =>
					b.workingCount - a.workingCount ||
					b.needsCount - a.needsCount ||
					b.totalCount - a.totalCount ||
					a.name.localeCompare(b.name),
			);
			return stats;
		}
		const byProject = new Map<string, { name: string; needs: number; working: number; total: number }>();
		for (const session of activePi) {
			const entry = byProject.get(session.project) ?? {
				name: session.projectName,
				needs: 0,
				working: 0,
				total: 0,
			};
			entry.total++;
			if (session.state === "working") entry.working++;
			if (session.state === "waiting" || session.state === "failed") entry.needs++;
			byProject.set(session.project, entry);
		}
		for (const item of activeAcp) {
			const state = acpStatusToState(item.status);
			const entry = byProject.get(item.workspace) ?? {
				name: item.projectName,
				needs: 0,
				working: 0,
				total: 0,
			};
			entry.total++;
			if (state === "working") entry.working++;
			if (state === "waiting" || state === "failed") entry.needs++;
			byProject.set(item.workspace, entry);
		}
		return [...byProject.entries()]
			.map(
				([id, s]): SpaceTile => ({
					kind: "project",
					id,
					name: s.name,
					color: stableProjectColor(id),
					needsCount: s.needs,
					workingCount: s.working,
					totalCount: s.total,
				}),
			)
			.sort(
				(a, b) =>
					b.workingCount - a.workingCount ||
					b.needsCount - a.needsCount ||
					b.totalCount - a.totalCount ||
					a.name.localeCompare(b.name),
			);
	}, [triage.groups, triage.of, activePi, activeAcp]);

	const activeSpaces = useMemo(
		() => spaceStats.filter((s) => s.workingCount > 0 || s.needsCount > 0 || s.totalCount > 0),
		[spaceStats],
	);
	const visibleSpaces = showAllSpaces ? spaceStats : (activeSpaces.length > 0 ? activeSpaces : spaceStats).slice(0, 6);

	// Stale idle sessions older than the chosen window (eligible for safe bulk settle).
	const staleIdle = useMemo(() => {
		if (windowMs === null) return filterBulkEligibleSessions([], "settle", triage.of, now, sessions.rows);
		const cutoff = now - windowMs;
		const older = activePi.filter((s) => s.state !== "working" && s.state !== "waiting" && s.at <= cutoff);
		return filterBulkEligibleSessions(older, "settle", triage.of, now, sessions.rows);
	}, [windowMs, now, activePi, triage.of, sessions.rows]);

	const emptyText: Record<HomeTab, string> = {
		review: "Nothing waiting for review in this window.",
		working: "No sessions are working right now.",
		recent: homeWindow === "all" ? "No active sessions yet." : `No activity in the last ${homeWindow}.`,
	};

	const openRow = (row: ActivityRow) => {
		if (row.kind === "pi") go(sessionSpot(row.session.id));
		else go(acpSpot(row.item.id, row.item.workspace));
	};

	const openSpace = (tile: SpaceTile) => {
		if (tile.kind === "group") setFilter({ ...NO_FILTER, groups: [tile.id] });
		else setFilter({ ...NO_FILTER, projects: [tile.id] });
	};

	const quickSettle = (sessionId: SessionId) => {
		triage.set({ session: sessionId, settled: true });
	};

	return (
		<div className={styles.home} data-ascend-home="">
			<Wallpaper look={look} />
			<div className={styles.homePage}>
				<div className={styles.hero}>
					<header>
						<h2>What should we build?</h2>
						<p>
							{greeting()}. {working === 0 ? "Nothing running" : `${working} working`}
							{waiting > 0 ? (
								<>
									{" · "}
									{hasFeed ? (
										<button
											className={styles.inlineLink}
											onClick={() => go({ view: "feed", piece: [] })}
											type="button"
										>
											{waiting} need you in Feed
										</button>
									) : (
										`${waiting} need you`
									)}
								</>
							) : null}
							.
						</p>
					</header>
					<SessionLauncher shell={shell} />
				</div>

				{allActivity.length > 0 ? (
					<section aria-label="Recent sessions" className={styles.homeActivity} data-ascend-home-activity="">
						<div className={styles.homeTabBar}>
							<div className={styles.homeTabs} role="tablist">
								{(
									[
										["review", "Ready for review", reviewRows.length],
										["working", "Working", workingRows.length],
										["recent", "All recent", recentRows.length],
									] as const
								).map(([value, label, count]) => (
									<button
										aria-selected={activeTab === value}
										className={styles.homeTab}
										key={value}
										onClick={() => {
											setTab(value);
											setShowAllRows(false);
										}}
										role="tab"
										type="button"
									>
										<span>{label}</span>
										<b>{count}</b>
									</button>
								))}
							</div>
							<div className={styles.homeWindowBar}>
								{HOME_WINDOWS.map((w) => (
									<button
										aria-pressed={homeWindow === w.value}
										key={w.value}
										onClick={() => setHomeWindow(w.value)}
										type="button"
									>
										{w.label}
									</button>
								))}
							</div>
						</div>

						{visibleRows.length === 0 ? (
							<p className={styles.homeEmpty}>{emptyText[activeTab]}</p>
						) : (
							<div className={styles.homeRows}>
								{visibleRows.map((row) => {
									const statusTone =
										row.state === "working"
											? "working"
											: row.state === "waiting" || row.state === "failed"
												? "needs"
												: row.state === "ready" || row.unread
													? "ready"
													: "idle";
									const statusText =
										row.state === "working"
											? "Working"
											: row.state === "failed"
												? "Failed"
												: row.state === "waiting"
													? "Needs you"
													: row.state === "ready" || row.unread
														? "Ready"
														: "Idle";
									return (
										<div className={styles.homeRow} key={row.key}>
											<button
												className={styles.homeRowMain}
												onClick={() => openRow(row)}
												onPointerDown={(event) => {
													if (event.button === 0 && row.kind === "pi")
														prepareSession(preHold, row.session.id, row.session.row);
												}}
												type="button"
											>
												<span className={styles.homeRowIcon}>
													{row.kind === "pi" ? (
														<SessionMark
															reason={reasonOf(row.session.row)}
															status={markOf(row.session.row)}
														/>
													) : (
														<SmartToyIcon />
													)}
												</span>
												<span className={styles.homeRowTitle}>{row.title}</span>
												<span className={styles.homeRowMeta}>{row.meta}</span>
												<span className={styles.homeRowState} data-tone={statusTone}>
													{statusText}
												</span>
												<span className={styles.homeRowTime}>
													<TimeAgo at={row.at as EpochMs} />
												</span>
											</button>
											{row.state !== "working" && row.state !== "waiting" ? (
												<button
													aria-label={`Settle ${row.title}`}
													className={styles.homeRowAction}
													onClick={() =>
														quickSettle(
															row.kind === "pi" ? row.session.id : (row.item.id as unknown as SessionId),
														)
													}
													title="Settle: done, tuck out of the way"
													type="button"
												>
													<CheckIcon />
												</button>
											) : (
												<span aria-hidden="true" className={styles.homeRowActionPlaceholder} />
											)}
										</div>
									);
								})}
							</div>
						)}

						{shownRows.length > COLLAPSED_ROWS ? (
							<button className={styles.homeMoreLink} onClick={() => setShowAllRows((v) => !v)} type="button">
								{showAllRows ? "Show fewer" : `Show ${shownRows.length - COLLAPSED_ROWS} more`}
							</button>
						) : null}
					</section>
				) : null}

				{spaceStats.length > 0 ? (
					<section aria-label="Spaces" className={styles.homeSpaces} data-ascend-home-spaces="">
						<div className={styles.homeSpacesHead}>
							<h3>{triage.groups.length > 0 ? "Spaces" : "Projects"}</h3>
							<div className={styles.homeSpacesActions}>
								{spaceStats.length > visibleSpaces.length || showAllSpaces ? (
									<button onClick={() => setShowAllSpaces((v) => !v)} type="button">
										{showAllSpaces ? "Active only" : `All ${spaceStats.length}`}
									</button>
								) : null}
								<button onClick={() => ask({ kind: "group" })} type="button">
									<LayersIcon />
									New group
								</button>
							</div>
						</div>
						<div className={styles.spaceGrid}>
							{visibleSpaces.map((tile) => (
								<button
									className={styles.spaceCard}
									key={`${tile.kind}:${tile.id}`}
									onClick={() => openSpace(tile)}
									type="button"
								>
									<SpaceRidge color={tile.color} />
									<SpaceTitle tile={tile} />
									<span className={styles.spaceCardMeta}>
										{tile.needsCount > 0 ? (
											<b className={styles.spaceCardWait}>{tile.needsCount} need you · </b>
										) : null}
										{tile.workingCount > 0
											? `${tile.workingCount} working`
											: `${tile.totalCount} ${tile.totalCount === 1 ? "session" : "sessions"}`}
									</span>
								</button>
							))}
						</div>
					</section>
				) : null}

				{staleIdle.eligible.length > 0 && homeWindow !== "all" ? (
					<div className={styles.homeNudge} data-ascend-home-nudge="">
						<span className={styles.homeNudgeText}>
							<AutoAwesomeIcon />
							<span>
								<strong>{staleIdle.eligible.length}</strong> idle{" "}
								{staleIdle.eligible.length === 1 ? "session" : "sessions"} older than {homeWindow}. Pinned and
								working sessions are left alone.
							</span>
						</span>
						<Button density="compact" hierarchy="secondary" onClick={() => setConfirmSweep(true)} type="button">
							Review and settle
						</Button>
					</div>
				) : null}

				{confirmSweep ? (
					<ConfirmSheet
						act={`Settle ${staleIdle.eligible.length}`}
						data={{ "data-ascend-home-sweep": "" }}
						onClose={() => setConfirmSweep(false)}
						onConfirm={async () => {
							const fresh = filterBulkEligibleSessions(
								staleIdle.eligible,
								"settle",
								triage.of,
								Date.now(),
								sessions.rows,
							);
							for (const s of fresh.eligible) {
								triage.set({ session: s.id, settled: true });
							}
						}}
						text={`Mark ${staleIdle.eligible.length} idle sessions older than ${homeWindow} as settled (they return automatically if they answer again). Pinned and working sessions are untouched.`}
						title={`Settle ${staleIdle.eligible.length} idle sessions?`}
					/>
				) : null}
			</div>
		</div>
	);
}

function SpaceRidge({ color }: { readonly color: string }) {
	return (
		<svg aria-hidden="true" className={styles.spaceRidge} preserveAspectRatio="none" viewBox="0 0 240 44">
			<path d="M0 32 L34 16 L66 26 L108 10 L148 24 L192 14 L240 28 L240 44 L0 44 Z" fill={color} opacity="0.12" />
			<path d="M0 36 L44 22 L86 30 L132 18 L178 28 L216 20 L240 32 L240 44 L0 44 Z" fill={color} opacity="0.18" />
		</svg>
	);
}

const NO_READ = [] as const;
const ANY_PLACE = {} as const;
const CONTROLLER_READ = ["config"] as const;
const INSTABOX_TEMPLATES = INSTABOX_TEMPLATE_PRESETS.filter((p) => p.value !== "custom");

/** Keep Home and /new (including nested threads) on the same placement path. */
export function SessionLauncher({
	shell: { go, pi, acpProviders, fleet, triage },
	parent,
}: {
	readonly shell: Shell;
	readonly parent?: Session | undefined;
}) {
	const nativePicker = useRef<NonNullable<AcpPickerBridge["nativePicker"]>["current"]>(null);
	const [acpPick, setAcpPick] = useState<AcpLaunchPick>();
	const [boxMode, setBoxMode] = useState(false);

	const bridge = useMemo<AcpPickerBridge>(
		() => ({
			nativePicker,
			providers: acpProviders,
			active: acpPick,
			onPickAcp: (pick) => setAcpPick(pick),
			onClearAcp: () => setAcpPick(undefined),
		}),
		[acpProviders, acpPick],
	);

	const me = useMe();
	const unavailable =
		me?.kind !== "person" || !me.owner
			? "owner only"
			: fleet.controllerId === undefined
				? "Fleet unavailable"
				: undefined;
	const [busy, setBusy] = useState(false);
	const nest = (session: SessionId) => {
		if (parent) triage.set({ session, parent: parent.id });
	};
	const started = (session: SessionId) => {
		nest(session);
		go(sessionSpot(session));
	};
	const readyAcpProviders = useMemo(() => acpProviders.filter((p) => p.ready), [acpProviders]);
	if (pi === PI_WORKSPACE) return null;
	return (
		<>
			<div className={styles.homeEnvSwitch} data-ascend-home-env="">
				<button
					disabled={busy}
					aria-pressed={!boxMode && acpPick === undefined}
					onClick={() => {
						setBoxMode(false);
						setAcpPick(undefined);
					}}
					type="button"
				>
					Standard
				</button>
				<button
					disabled={busy || !!unavailable}
					aria-pressed={boxMode && acpPick === undefined}
					data-ascend-new-instabox=""
					onClick={() => {
						setAcpPick(undefined);
						setBoxMode(true);
					}}
					type="button"
				>
					<ComputerIcon />
					Run in InstaBox VM{unavailable && ` · ${unavailable}`}
				</button>
				{readyAcpProviders.map((p) => {
					const active = acpPick?.providerId === p.providerId;
					return (
						<button
							key={p.providerId}
							disabled={busy}
							aria-pressed={active}
							data-ascend-home-acp={p.harness}
							onClick={() => {
								setBoxMode(false);
								const first = p.models[0];
								const levels = first?.thoughtLevels ?? [];
								setAcpPick({
									providerId: p.providerId,
									providerName: p.name,
									harness: p.harness,
									model: first?.id ?? "",
									modelName: first?.name ?? first?.id ?? "",
									thoughtLevel: levels[0] ?? "",
									thoughtLevels: levels,
								});
							}}
							type="button"
						>
							<SmartToyIcon />
							{p.name}
						</button>
					);
				})}
			</div>
			{acpPick !== undefined ? <small>ACP runs on the host only.</small> : null}
			<div className={styles.composer}>
				{boxMode ? (
					<InstaboxStartComposer
						boxes={fleet.boxes}
						unavailable={unavailable}
						onBusy={setBusy}
						onMade={nest}
						onStarted={(session) => go(sessionSpot(session))}
						pi={pi}
						nestedPlace={parent?.project}
					/>
				) : (
					<AcpPickerBridgeContext.Provider value={bridge}>
						{acpPick ? (
							<AcpStartComposer
								onBack={() => setAcpPick(undefined)}
								onPickChange={setAcpPick}
								onStarted={(thing, workspace) => go(acpSpot(thing, workspace))}
								pi={pi}
								pick={acpPick}
							/>
						) : (
							<StartComposer key={pi} onStarted={started} place={parent?.project ?? pi} />
						)}
					</AcpPickerBridgeContext.Provider>
				)}
			</div>
		</>
	);
}

function InstaboxStartComposer({
	pi,
	boxes,
	nestedPlace,
	unavailable,
	onBusy,
	onMade,
	onStarted,
}: {
	readonly pi: WorkspaceId;
	readonly boxes: readonly FleetBox[];
	readonly nestedPlace: WorkspaceId | undefined;
	readonly unavailable: string | undefined;
	readonly onBusy: (busy: boolean) => void;
	readonly onMade: (session: SessionId) => void;
	readonly onStarted: (session: SessionId) => void;
}) {
	const places = useRolePlaces(pi, ANY_PLACE);
	const projects = useMemo(
		() =>
			places.kind === "ready"
				? places.rows
						.filter((row) => row.workspace !== pi && row.kind === Project.name)
						.map((row) => ({ workspace: row.workspace, name: row.path.at(-1)?.name ?? "Project" }))
				: [],
		[places, pi],
	);
	const [targetWorkspace, setTargetWorkspace] = useState<WorkspaceId>(pi);
	const effectiveWorkspace = nestedPlace ?? targetWorkspace;
	const staleProject =
		nestedPlace === undefined && targetWorkspace !== pi && !projects.some((p) => p.workspace === targetWorkspace);
	const piRoot = useWorkspace(pi, NO_READ);
	const targetWs = useWorkspace(effectiveWorkspace, NO_READ);
	const makeThing = piRoot.kind === "ready" ? piRoot.held.can.make : undefined;
	const makeWs = targetWs.kind === "ready" ? targetWs.held.can.make : undefined;

	const offered = useSessionModels(effectiveWorkspace, "new");
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const [pickedModel, setPickedModel] = useState<ModelChoice | null>();
	const model = pickedModel === undefined ? firstOffered(models) : pickedModel;

	const controllerHold = useHeld(InstaboxController, {}, CONTROLLER_READ);
	const defaultSnapshotId =
		controllerHold.kind === "ready" ? controllerHold.held.data.config.defaultSnapshotId.trim() : "";
	const defaultTemplate =
		controllerHold.kind === "ready" && controllerHold.held.data.config.defaultTemplate.trim() !== ""
			? controllerHold.held.data.config.defaultTemplate.trim()
			: "universal";
	const defaultAutoSuspend =
		controllerHold.kind === "ready" ? controllerHold.held.data.config.defaultAutoSuspendSeconds : 600;

	const [boxTarget, setBoxTarget] = useState<InstaboxMachineId | "new">("new");
	const [repo, setRepo] = useState("/data/workspace");
	const [request, setRequest] = useState<{
		machine: InstaboxMachineId;
		placement: Placement;
		text: string;
		model: ModelChoice;
	}>();
	const machine = useThing(InstaboxMachineKind, pi, request?.machine, NO_READ);
	const [imageChoice, setImageChoice] = useState<string>("default");
	const [size, setSize] = useState<string>("");
	const [shared, setShared] = useState<boolean>(false);
	const [prompt, setPrompt] = useState<string>("");
	const [stage, setStage] = useState<string>("");
	const [deliveryError, setDeliveryError] = useState<{ session: SessionId; error: string }>();
	const [pendingSend, setPendingSend] = useState<{ readonly session: SessionId; readonly text: string }>();
	const action = useAction();

	const effectiveSnapshot = imageChoice === "default" ? defaultSnapshotId : "";
	const effectiveTemplate = imageChoice === "default" ? defaultTemplate : imageChoice;
	const selectedExisting = boxTarget === "new" ? undefined : boxes.find((b) => b.id === boxTarget);
	const busy = action.pending || request !== undefined || pendingSend !== undefined;
	const repoRoot = selectedExisting?.workspaceDir ?? "/data/workspace";
	const problem =
		unavailable ??
		(controllerHold.kind !== "ready"
			? "Fleet settings unavailable. Check owner access."
			: staleProject || !makeWs
				? "Session workspace unavailable."
				: boxTarget === "new"
					? makeThing
						? undefined
						: "VM provisioning unavailable."
					: boxProblem(selectedExisting, shared)) ??
		(shared && !validRepo(repo, repoRoot)
			? `Enter an absolute Git repository path at or under ${repoRoot} on the VM.`
			: undefined);
	const canSubmit = !busy && !problem && prompt.trim() !== "" && model != null;

	// A freshly made thing must first be held by its exact ID. Only an explicit launch sets request.
	const inFlight = useRef(false);
	const finish = useEffectEvent(async (job: NonNullable<typeof request>) => {
		if (inFlight.current || machine.kind === "loading") return;
		inFlight.current = true;
		const res = await action.run(async (ctx) => {
			if (unavailable || controllerHold.kind !== "ready" || !makeWs || staleProject)
				throw new Error("InstaBox or session workspace unavailable.");
			if (machine.kind === "failed") throw new Error(machine.error);
			if (machine.kind === "unavailable") throw new Error(machine.why ?? "InstaBox VM unavailable.");
			const location = await privatePlacement(
				job.machine,
				job.placement,
				machine.held.can.manage?.prepareThread,
				ctx,
			);
			setStage("Starting private session inside VM…");
			const madeSession = await makeWs.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					name: job.text.slice(0, 64),
					input: { model: job.model, ...location, nameFromFirstMessage: true },
				},
				ctx,
			);
			return sessionOf(madeSession.workspace);
		});
		inFlight.current = false;
		setRequest(undefined);
		setStage("");
		if (res.kind === "done") {
			onMade(res.value);
			setPendingSend({ session: res.value, text: job.text });
		} else onBusy(false);
	});
	useEffect(() => {
		if (request && machine.kind !== "loading") void finish(request);
	}, [request, machine.kind]);
	const launch = async () => {
		if (!canSubmit || model === null || model === undefined || makeWs === undefined) return;
		const text = prompt.trim();
		setDeliveryError(undefined);

		onBusy(true);
		let machine = boxTarget;
		if (machine === "new") {
			const res = await action.run(async (ctx) => {
				if (makeThing === undefined) throw new Error("Cannot provision InstaBox VM here.");
				const pickedSize = INSTABOX_SIZE_PRESETS.find((p) => p.value === size);
				// The cloud-visible name must not contain a private prompt.
				const boxName = `box-${shared ? "shared" : "dedicated"}-${Date.now().toString(36)}`;
				setStage(
					effectiveSnapshot
						? `Provisioning VM from snapshot ${effectiveSnapshot}…`
						: `Provisioning new ${effectiveTemplate} InstaBox VM…`,
				);
				const input: InstaboxMachineInput = {
					mode: "provision",
					machineName: boxName,
					...(effectiveSnapshot !== "" ? { snapshotId: effectiveSnapshot } : { template: effectiveTemplate }),
					...(pickedSize?.vcpus !== undefined ? { vcpus: pickedSize.vcpus } : {}),
					...(pickedSize?.memMiB !== undefined ? { memMiB: pickedSize.memMiB } : {}),
					...(shared ? { boundSessionId: "*" } : {}),
					autoSuspendSeconds: defaultAutoSuspend,
					workspaceDir: "/data/workspace",
				};
				const madeBox = await makeThing.makeThing(
					{
						kind: InstaboxMachineKind.name,
						name: boxName,
						input,
					},
					ctx,
				);
				return madeBox.thing as InstaboxMachineId;
			});
			if (res.kind !== "done") {
				setStage("");
				onBusy(false);
				return;
			}
			machine = res.value;
			setBoxTarget(machine);
		}
		setStage(shared ? "Preparing Git worktree…" : "Preparing dedicated VM…");
		setRequest({ machine, model, text, placement: { shared, repo: shared ? repo.trim() : "" } });
	};

	return (
		<form
			className={styles.acpComposer}
			data-ascend-instabox-composer=""
			onSubmit={(event) => {
				event.preventDefault();
				void launch();
			}}
		>
			<div className={styles.acpComposerHead}>
				<span className={styles.acpChip}>
					<ComputerIcon />
					<b>
						{boxTarget === "new"
							? shared
								? "New shared InstaBox VM"
								: "New dedicated InstaBox VM"
							: (selectedExisting?.name ?? "Unavailable VM")}
					</b>
					<span>Private Pi session</span>
				</span>
			</div>

			<textarea
				aria-label="Prompt for InstaBox VM session"
				className={styles.acpTextarea}
				disabled={busy}
				onChange={(event) => setPrompt(event.currentTarget.value)}
				onKeyDown={(event) => {
					if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
					if (event.shiftKey) return;
					if (event.ctrlKey || event.metaKey || event.altKey) {
						event.preventDefault();
						const el = event.currentTarget;
						const start = el.selectionStart ?? prompt.length;
						const end = el.selectionEnd ?? prompt.length;
						setPrompt(`${prompt.slice(0, start)}\n${prompt.slice(end)}`);
						requestAnimationFrame(() => {
							el.selectionStart = start + 1;
							el.selectionEnd = start + 1;
						});
						return;
					}
					event.preventDefault();
					void launch();
				}}
				placeholder="What should this InstaBox VM thread build? (Enter to launch, Shift+Enter for new line)…"
				rows={3}
				value={prompt}
			/>

			<div className={styles.acpComposerFoot}>
				<fieldset disabled={busy} className={styles.instaboxOptionsRow}>
					<ModelPicker
						addProvidersAt={effectiveWorkspace}
						models={models}
						onChange={setPickedModel}
						value={model ?? null}
						variant="ghost"
					/>
					<select
						aria-label="InstaBox target"
						className={styles.instaboxSelect}
						onChange={(event) => {
							const value = event.currentTarget.value;
							const box = boxes.find((b) => b.id === value);
							if (box) {
								setBoxTarget(box.id);
								setShared(box.shared);
								setRepo(box.workspaceDir);
							} else if (value === "new" || value === "shared") {
								setBoxTarget("new");
								setShared(value === "shared");
								setRepo("/data/workspace");
							}
						}}
						value={boxTarget === "new" && shared ? "shared" : boxTarget}
					>
						<option value="new">+ New dedicated VM</option>
						<option value="shared">+ New shared VM · Git worktree</option>
						{boxTarget !== "new" && !selectedExisting && (
							<option disabled value={boxTarget}>
								Unavailable VM
							</option>
						)}
						{boxes.map((b) => {
							const reason = boxProblem(b, b.shared);
							return (
								<option disabled={!!reason} key={b.id} value={b.id}>
									{b.name} (
									{reason ??
										`${b.shared ? "shared · Git worktree" : "dedicated"}, ${b.cloudState === "running" ? "running" : `${b.cloudState} · auto-wake`}`}
									)
								</option>
							);
						})}
					</select>
					{boxTarget === "new" ? (
						<>
							<select
								aria-label="Template or snapshot"
								className={styles.instaboxSelect}
								onChange={(event) => setImageChoice(event.currentTarget.value)}
								value={imageChoice}
							>
								<option value="default">
									{defaultSnapshotId
										? `Default snapshot (${defaultSnapshotId})`
										: `Default (${defaultTemplate})`}
								</option>
								{INSTABOX_TEMPLATES.map((p) => (
									<option key={p.value} value={p.value}>
										{p.value}
									</option>
								))}
							</select>
							<select
								aria-label="VM size"
								className={styles.instaboxSelect}
								onChange={(event) => setSize(event.currentTarget.value)}
								value={size}
							>
								{INSTABOX_SIZE_PRESETS.map((p) => (
									<option key={p.value} value={p.value}>
										{p.label}
									</option>
								))}
							</select>
						</>
					) : null}
					{shared && (
						<>
							<label>
								Git repo on VM{" "}
								<input
									className={styles.instaboxSelect}
									value={repo}
									onChange={(e) => setRepo(e.currentTarget.value)}
								/>
							</label>
							<small>
								Each thread gets a new Git worktree. The repo must already exist at or under {repoRoot} on the
								VM with a commit. For a new VM, use a snapshot or image containing it. No host files are copied.
							</small>
						</>
					)}
					{nestedPlace === undefined && (projects.length > 0 || staleProject) ? (
						<select
							aria-label="Project"
							className={styles.instaboxSelect}
							onChange={(event) => setTargetWorkspace(event.currentTarget.value as WorkspaceId)}
							value={effectiveWorkspace}
						>
							<option value={pi}>No project</option>
							{staleProject && (
								<option disabled value={targetWorkspace}>
									Unavailable project
								</option>
							)}
							{projects.map((p) => (
								<option key={p.workspace} value={p.workspace}>
									{p.name}
								</option>
							))}
						</select>
					) : null}
				</fieldset>
				<Button density="compact" disabled={!canSubmit} pending={busy} type="submit">
					{stage || (boxTarget !== "new" ? "Start in VM" : "Spin up VM & start")}
				</Button>
			</div>

			{!busy && <ErrorLine text={problem} />}
			{deliveryError && (
				<div>
					<ErrorLine text={`Session created but delivery not confirmed: ${deliveryError.error}`} />
					<button type="button" onClick={() => onStarted(deliveryError.session)}>
						Open the session before resending
					</button>
				</div>
			)}
			{pendingSend !== undefined ? (
				<SeedInstaboxMessage
					onSent={() => onStarted(pendingSend.session)}
					onFailed={(error) => {
						setDeliveryError({ session: pendingSend.session, error });
						setPendingSend(undefined);
						onBusy(false);
					}}
					session={pendingSend.session}
					text={pendingSend.text}
				/>
			) : null}
			<ErrorLine text={action.error ?? (offered.kind === "failed" ? offered.error : undefined)} />
		</form>
	);
}

function SeedInstaboxMessage({
	session,
	text,
	onFailed,
	onSent,
}: {
	readonly session: SessionId;
	readonly text: string;
	readonly onSent: () => void;
	readonly onFailed: (error: string) => void;
}) {
	const feed = useHeld(AgentConversation, { session, conversation: ROOT_MAIN }, NO_READ);
	const send = feed.kind === "ready" ? feed.held.can.send : undefined;
	const action = useAction();
	const begun = useRef(false);
	const fire = useEffectEvent(async () => {
		if (begun.current || feed.kind === "loading") return;
		begun.current = true;
		if (!send) {
			onFailed(feed.kind === "failed" ? feed.error : "Session unavailable or send permission denied.");
			return;
		}
		const res = await action.run((ctx) =>
			send.submit({ parts: [text], whenBusy: "followUp", requestId: `ascend-instabox-${session}` }, ctx),
		);
		if (res.kind === "done") onSent();
		else onFailed(res.kind === "failed" ? res.error : "Message pending");
	});
	useEffect(() => {
		if (feed.kind !== "loading") void fire();
	}, [feed.kind]);
	return null;
}

const ACP_LOCAL_PREF_KEY = "acp.local-mcps.v1";

function readHomeAcpLocalPref(): { enabled: boolean; machineFile: boolean; executor: boolean } {
	try {
		const raw = localStorage.getItem(ACP_LOCAL_PREF_KEY);
		if (!raw) return { enabled: false, machineFile: true, executor: true };
		const parsed = JSON.parse(raw) as { enabled?: unknown; machineFile?: unknown; names?: unknown };
		const names = Array.isArray(parsed.names) ? parsed.names.filter((n): n is string => typeof n === "string") : [];
		return {
			enabled: parsed.enabled === true,
			machineFile: parsed.machineFile === true,
			executor: names.includes("executor"),
		};
	} catch {
		return { enabled: false, machineFile: true, executor: true };
	}
}

function saveHomeAcpLocalPref(pref: { enabled: boolean; machineFile: boolean; executor: boolean }) {
	try {
		const prevRaw = localStorage.getItem(ACP_LOCAL_PREF_KEY);
		const prev = prevRaw ? (JSON.parse(prevRaw) as { names?: unknown }) : {};
		const prevNames = Array.isArray(prev.names)
			? prev.names.filter((n): n is string => typeof n === "string" && n !== "executor")
			: [];
		const names = pref.executor ? ["executor", ...prevNames] : prevNames;
		localStorage.setItem(
			ACP_LOCAL_PREF_KEY,
			JSON.stringify({ enabled: pref.enabled, machineFile: pref.machineFile, names }),
		);
	} catch {
		// Ignore storage errors.
	}
}

/**
 * Architecture-C ACP launch composer shown on Home when the user picks an Antigravity or Mistral Vibe tab
 * in the Model Picker: creates a genuine `acp.session` thing in Global or a chosen Project and opens it inside Ascend.
 */
export function AcpStartComposer({
	pi,
	pick,
	onPickChange,
	onBack,
	onStarted,
}: {
	readonly pi: WorkspaceId;
	readonly pick: AcpLaunchPick;
	readonly onPickChange: (next: AcpLaunchPick) => void;
	readonly onBack: () => void;
	readonly onStarted: (thing: ThingId, workspace: WorkspaceId) => void;
}) {
	const places = useRolePlaces(pi, ANY_PLACE);
	const projects = useMemo(
		() =>
			places.kind === "ready"
				? places.rows
						.filter((row) => row.workspace !== pi && row.kind === Project.name)
						.map((row) => ({ workspace: row.workspace, name: row.path.at(-1)?.name ?? "Project" }))
				: [],
		[places, pi],
	);
	const [targetWorkspace, setTargetWorkspace] = useState<WorkspaceId>(pi);
	const effectiveWorkspace =
		targetWorkspace === pi || projects.some((p) => p.workspace === targetWorkspace) ? targetWorkspace : pi;
	const target = useWorkspace(effectiveWorkspace, NO_READ);
	const make = target.kind === "ready" ? target.held.can.make : undefined;
	const action = useAction();
	const [folder, setFolder] = useState(() => {
		try {
			return localStorage.getItem("ascend.acp-folder.v1")?.trim() || "/data/home";
		} catch {
			return "/data/home";
		}
	});
	const acpFolderId = useId();
	const [prompt, setPrompt] = useState("");
	const initialLocal = useMemo(() => readHomeAcpLocalPref(), []);
	const [localTools, setLocalTools] = useState(initialLocal.enabled);
	const [localMachineFile, setLocalMachineFile] = useState(initialLocal.machineFile);
	const [localExecutor, setLocalExecutor] = useState(initialLocal.executor);

	const [created, setCreated] = useState<{
		thing: ThingId;
		workspace: WorkspaceId;
		text: string;
		delegate: boolean;
		localConfig?: { readonly machineFile: boolean; readonly names: readonly string[] };
	}>();
	const [delegate, setDelegate] = useState(false);
	const connection = useRegistry(PageConnection);
	const offline = connection !== undefined && connection !== "connected";
	if (created)
		return <FirstAcpTurn {...created} offline={offline} open={() => onStarted(created.thing, created.workspace)} />;
	const launch = async () => {
		if (offline || action.pending || prompt.length > maxPrompt) return;
		if (make === undefined || folder.trim() === "") return;
		try {
			localStorage.setItem("ascend.acp-folder.v1", folder.trim());
		} catch {
			// Ignore storage errors.
		}
		saveHomeAcpLocalPref({ enabled: localTools, machineFile: localMachineFile, executor: localExecutor });
		const title =
			prompt.trim() === ""
				? `${pick.providerName} · ${pick.modelName || acpHarnessLabel(pick.harness)}`
				: prompt.trim().slice(0, 64).trimEnd();
		const result = await action.run((ctx) =>
			make.makeThing(
				{
					kind: AcpSessionKind.name,
					name: title,
					input: {
						providerId: pick.providerId,
						folder: folder.trim(),
						...(pick.model !== "" ? { model: pick.model } : {}),
						...(pick.thoughtLevel !== "" ? { thoughtLevel: pick.thoughtLevel } : {}),
					},
				},
				ctx,
			),
		);
		if (result.kind === "done") {
			const localConfig = localTools
				? { machineFile: localMachineFile, names: localExecutor ? ["executor"] : [] }
				: undefined;
			if (!prompt.trim() && !localConfig) onStarted(result.value.thing, effectiveWorkspace);
			else
				setCreated({
					thing: result.value.thing,
					workspace: effectiveWorkspace,
					text: prompt,
					delegate: delegate && pick.harness !== "custom",
					localConfig,
				});
		}
	};

	return (
		<form
			className={styles.acpComposer}
			data-ascend-acp-composer=""
			onSubmit={(event) => {
				event.preventDefault();
				void launch();
			}}
		>
			<div className={styles.acpComposerHead}>
				<span className={styles.acpChip}>
					<SmartToyIcon />
					<b>{pick.providerName}</b>
					{pick.modelName !== "" ? <span>{pick.modelName}</span> : null}
				</span>
				{pick.thoughtLevels.length > 0 ? (
					<div className={styles.acpThoughtBar}>
						{pick.thoughtLevels.map((level) => (
							<button
								aria-pressed={pick.thoughtLevel === level}
								key={level}
								onClick={() => onPickChange({ ...pick, thoughtLevel: level })}
								type="button"
							>
								{level}
							</button>
						))}
					</div>
				) : null}
				<button className={styles.acpSwitchBack} onClick={onBack} type="button">
					Switch to Pi models
				</button>
			</div>
			<textarea
				aria-label="First message"
				readOnly={action.pending}
				className={styles.acpTextarea}
				onChange={(event) => setPrompt(event.currentTarget.value)}
				onKeyDown={(event) => {
					if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
					if (event.shiftKey) return;
					if (event.ctrlKey || event.metaKey || event.altKey) {
						event.preventDefault();
						const el = event.currentTarget;
						const start = el.selectionStart ?? prompt.length;
						const end = el.selectionEnd ?? prompt.length;
						setPrompt(`${prompt.slice(0, start)}\n${prompt.slice(end)}`);
						requestAnimationFrame(() => {
							el.selectionStart = start + 1;
							el.selectionEnd = start + 1;
						});
						return;
					}
					event.preventDefault();
					void launch();
				}}
				placeholder={`Message ${pick.providerName} (Enter to send, Shift+Enter for new line)…`}
				rows={3}
				value={prompt}
			/>
			<div className={styles.acpComposerFoot}>
				{projects.length > 0 ? (
					<label className={styles.acpFolderField}>
						<span>Project</span>
						<select
							aria-label="Project"
							onChange={(event) => setTargetWorkspace(event.currentTarget.value as WorkspaceId)}
							value={effectiveWorkspace}
						>
							<option value={pi}>No project</option>
							{projects.map((p) => (
								<option key={p.workspace} value={p.workspace}>
									{p.name}
								</option>
							))}
						</select>
					</label>
				) : null}
				<label className={styles.acpFolderField} htmlFor={acpFolderId}>
					<span>Folder</span>
					<BrowsableFolderInput
						id={acpFolderId}
						onChange={setFolder}
						placeholder="/path/to/repo"
						required
						value={folder}
						workspace={effectiveWorkspace}
					/>
				</label>
				<label title="Allow host CLIs, machine mcp.json, and Executor MCP from the very first message (keeps on for this thread)">
					<input
						type="checkbox"
						data-ascend-acp-local=""
						checked={localTools}
						disabled={action.pending}
						onChange={(e) => {
							const checked = e.currentTarget.checked;
							setLocalTools(checked);
							saveHomeAcpLocalPref({
								enabled: checked,
								machineFile: localMachineFile,
								executor: localExecutor,
							});
						}}
					/>{" "}
					Local tools (host CLIs &amp; MCPs)
				</label>
				{localTools && (
					<>
						<label>
							<input
								type="checkbox"
								data-ascend-acp-local-mcp=""
								checked={localMachineFile}
								disabled={action.pending}
								onChange={(e) => {
									const checked = e.currentTarget.checked;
									setLocalMachineFile(checked);
									saveHomeAcpLocalPref({
										enabled: localTools,
										machineFile: checked,
										executor: localExecutor,
									});
								}}
							/>{" "}
							mcp.json
						</label>
						<label>
							<input
								type="checkbox"
								data-ascend-acp-local-executor=""
								checked={localExecutor}
								disabled={action.pending}
								onChange={(e) => {
									const checked = e.currentTarget.checked;
									setLocalExecutor(checked);
									saveHomeAcpLocalPref({
										enabled: localTools,
										machineFile: localMachineFile,
										executor: checked,
									});
								}}
							/>{" "}
							Executor MCP
						</label>
					</>
				)}
				{pick.harness !== "custom" && prompt.trim() !== "" && (
					<label>
						<input
							type="checkbox"
							checked={delegate}
							disabled={action.pending}
							onChange={(e) => setDelegate(e.currentTarget.checked)}
						/>{" "}
						Delegate for this turn
					</label>
				)}
				<Button
					density="compact"
					disabled={offline || prompt.length > maxPrompt || make === undefined || folder.trim() === ""}
					pending={action.pending}
					type="submit"
				>
					{prompt.trim() ? "Start and send" : "Start empty session"}
				</Button>
			</div>
			{localTools && (
				<small className={styles.quietLine}>
					Local tools grants your host account&apos;s CLIs &amp; selected MCPs on this private thread from turn 1
					until turned off.
				</small>
			)}
			<ErrorLine
				text={
					offline
						? "Offline — reconnect to start."
						: prompt.length > maxPrompt
							? `Message exceeds ${maxPrompt} characters.`
							: action.error
				}
			/>
		</form>
	);
}

// Mounted only by a successful explicit submit, never by opening a thread or restoring a draft.
const FIRST_READ = ["session", "localMode"] as const;
function FirstAcpTurn({
	thing,
	workspace,
	text,
	delegate,
	localConfig,
	offline,
	open,
}: {
	thing: ThingId;
	workspace: WorkspaceId;
	text: string;
	delegate: boolean;
	localConfig?: { readonly machineFile: boolean; readonly names: readonly string[] };
	offline: boolean;
	open: () => void;
}) {
	const hold = useHeld(AcpSessionKind.contract, { workspace, thing }, FIRST_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const session = held?.data.session;
	const localMode = held?.data.localMode;
	const operate = held?.can.operate;
	const action = useAction(held);
	const phase = useRef<"new" | "arming" | "armed" | "sent" | "finished">("new");
	const [armed, setArmed] = useState(false);
	const [error, setError] = useState("");
	useEffect(() => {
		if (phase.current === "finished") return;
		// Navigate as soon as the server records the turn, not after a possibly interactive response.
		if (
			phase.current === "sent" &&
			text.trim() !== "" &&
			session?.transcript.some((item) => item.role === "user" && item.text === text)
		) {
			phase.current = "finished";
			open();
			return;
		}
		if (offline || hold.kind === "failed") {
			phase.current = "finished";
			setError("Connection interrupted. Check the thread before resending.");
			return;
		}
		if (!session || !operate) return;

		// Step 1: Arm thread-level Local tools when requested on the Home composer.
		if (localConfig && phase.current === "new") {
			if (session.status !== "idle" || session.transcript.length) {
				phase.current = "finished";
				setError("Local tools not enabled: the thread is unavailable or already in use.");
				return;
			}
			phase.current = "arming";
			void action
				.run(async (ctx) => {
					let names = [...localConfig.names];
					let rev = await operate
						.localReview({ names, machineFile: localConfig.machineFile }, ctx)
						.catch(() => null);
					if (!rev && names.length > 0) {
						names = [];
						rev = await operate.localReview({ names: [], machineFile: localConfig.machineFile }, ctx);
					}
					if (!rev) {
						throw new Error("Could not review local tools for this ACP thread.");
					}
					const available = rev.available;
					const allowedNames = names.filter((n) => available.includes(n));
					if (allowedNames.length !== names.length) {
						rev = await operate.localReview({ names: allowedNames, machineFile: localConfig.machineFile }, ctx);
					}
					await operate.keepLocal(
						{ receipt: rev.receipt, names: allowedNames, machineFile: localConfig.machineFile },
						ctx,
					);
				})
				.then((result) => {
					if (phase.current !== "arming") return;
					if (result.kind !== "done") {
						phase.current = "finished";
						setError(
							result.kind === "failed"
								? result.error
								: "Could not enable Local tools. Open the thread and enable Local tools manually.",
						);
						return;
					}
					if (!text.trim()) {
						phase.current = "finished";
						open();
						return;
					}
					phase.current = "armed";
					setArmed(true);
				});
			return;
		}

		// Step 2: Send first message once Local tools grant ID is live (or immediately if isolated mode).
		const readyToSend =
			(!localConfig && phase.current === "new") || (armed && phase.current === "armed" && Boolean(localMode?.id));
		if (!readyToSend) return;
		if (session.status !== "idle" || session.transcript.length) {
			phase.current = "finished";
			setError("First message not sent: the thread is unavailable or already in use.");
			return;
		}
		const threadLocalId = localConfig ? localMode?.id : undefined;
		phase.current = "sent";
		void action
			.run((ctx) =>
				operate.prompt(
					{
						text,
						...(delegate ? { delegate: true } : {}),
						...(threadLocalId ? { threadLocal: threadLocalId } : {}),
					},
					ctx,
				),
			)
			.then((result) => {
				if (phase.current !== "sent") return;
				if (
					result.kind !== "done" ||
					!result.value.transcript.some((item) => item.role === "user" && item.text === text)
				) {
					phase.current = "finished";
					setError(
						result.kind === "failed"
							? result.error
							: "Delivery not confirmed. Check the thread before resending.",
					);
				}
			});
	}, [session, localMode, armed, offline, hold.kind, operate, text, delegate, localConfig, action, open]);
	return (
		<div className={styles.acpComposer}>
			<output>
				{error || (localConfig ? "Enabling local tools & sending first message…" : "Sending first message…")}
			</output>
			<ErrorLine text={action.error} />
			{text.trim() ? (
				<textarea aria-label="First message" className={styles.acpTextarea} readOnly value={text} />
			) : null}
			{error && (
				<Button type="button" onClick={open}>
					Open created thread
				</Button>
			)}
		</div>
	);
}
function greeting(): string {
	const hour = new Date().getHours();
	return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

function SpaceTitle({ tile }: { tile: SpaceTile }) {
	const project = tile.kind === "project" ? leadingEmoji(tile.name) : undefined;
	return (
		<span className={styles.spaceCardTitle}>
			{project?.badge ?? <i style={{ background: tile.color }} />}
			<span>{project?.label ?? tile.name}</span>
		</span>
	);
}
