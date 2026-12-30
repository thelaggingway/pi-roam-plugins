// Ascend: one streamlined ADE shell around everything. Single crisp Ridge sidebar, unified Pi + ACP session list,
// searchable Views switcher (no Layout menu bloat), customizable appearance tokens, Fleet InstaBox VM footer chip,
// and a clean 3-tab mobile triage bar (Home / Feed / Session).

import { Drawer } from "@earendil-works/elanor-react";
import type { SessionId, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	type AppProps,
	ArrowBackIcon,
	type Command,
	ComputerIcon,
	EditIcon,
	ExpandMoreIcon,
	ForumIcon,
	HomeIcon,
	HostedView,
	homePath,
	MenuIcon,
	navigate,
	SearchIcon,
	Settings,
	SmartToyIcon,
	useAction,
	useCommand,
	useNarrowViewport,
	usePreHold,
	useRegistry,
	useSheet,
	useTargetNames,
	useThings,
	ViewAgendaIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useChrome } from "@earendil-works/pi-roam/v1/web/chrome";
import { SessionFrame } from "@earendil-works/pi-roam/v1/web/coding";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import {
	memo,
	type ReactNode,
	useCallback,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { NewAcpSessionCommand } from "../acp/commands.web.ts";
import { AcpSessionView } from "../acp/contract.ts";
import type { AcpBridgeProvider, AcpLaunchPick, AcpPickerBridge } from "../shared/acp-bridge.ts";
import { AcpPickerBridgeContext } from "../shared/acp-bridge.ts";
import { prepareSession } from "../shared/sessions/ahead.ts";
import { type Session, type Sessions, usePi, useSessions } from "../shared/sessions/sessions.ts";
import { Talk } from "../shared/sessions/talk.tsx";
import { MeasuredSession } from "../stats/contract.web.ts";
import {
	type AcpSessionItem,
	acpHarnessLabel,
	acpStatusToState,
	useAcpProviders,
	useAcpSessions,
} from "./acp-sessions.tsx";
import { useActiveFilter } from "./active-filter.ts";
import { type Agent, useAgents } from "./agents.tsx";
import styles from "./ascend.module.css";
import {
	CloseTabCommand,
	CommandPaletteCommand,
	FocusSearchCommand,
	NewSessionCommand,
	NextTabCommand,
	NextWaitingCommand,
	OpenHomeCommand,
	OpenSettingsCommand,
	PrevTabCommand,
	ToggleSidebarCommand,
	ToggleZenCommand,
} from "./commands.web.ts";
import { AscendApp } from "./contract.ts";
import { type AscendView, type AscendViewProps, AscendViews } from "./contract.web.ts";
import { type Asked, Dialogs } from "./dialogs.tsx";
import { type FleetStatus, useFleetStatus } from "./fleet-status.tsx";
import { AcpStartComposer, Home, SessionLauncher, Wallpaper } from "./home.tsx";
import {
	appearanceVarsOf,
	ChatDensity,
	type Look,
	LookPreference,
	MANAGED_APPEARANCE_VARS,
	MobileLayout,
	SIDEBAR_DEFAULT,
	SIDEBAR_MAX,
	SIDEBAR_MIN,
	sidebarWidthOf,
} from "./look.ts";
import { ViewsMenu } from "./menus.tsx";
import {
	ALL_SETTINGS,
	acpSpot,
	ascendRoute,
	HOME,
	type Spot,
	sessionSpot,
	shownAcp,
	shownHelper,
	shownSession,
	spotAt,
} from "./route.ts";
import { useSessionMatches, viewThreads } from "./session-list.tsx";
import { AcpSessionMenu, SessionMenu } from "./session-menu.tsx";
import { Sidebar } from "./sidebar.tsx";
import { useSnoozeWake } from "./snooze.ts";
import { Tabs } from "./tabs.tsx";
import { type Filter, tabFrom } from "./tree.ts";
import { type TriageDesk, useTriage } from "./use-triage.ts";

/** Home as a view among the others: the first everywhere. */
const HOME_VIEW: AscendView = {
	id: "home",
	label: "Home",
	description: "Start a Pi or ACP session",
	icon: HomeIcon,
	key: "KeyH",
	command: OpenHomeCommand,
	order: 0,
	primary: true,
	component: () => null,
};

/** What every part of the window needs: where it is, how it moves, what there is. */
export type Shell = {
	readonly spot: Spot;
	readonly go: (spot: Spot) => void;
	readonly views: readonly AscendView[];
	readonly sessions: Sessions;
	readonly sessionById: ReadonlyMap<string, Session>;
	readonly prepare: (session: SessionId) => void;
	readonly acpSessions: readonly AcpSessionItem[];
	readonly acpProviders: readonly AcpBridgeProvider[];
	readonly fleet: FleetStatus;
	/** Pi's own id: `PI_WORKSPACE` stands for it in a few lists only. */
	readonly pi: WorkspaceId;
	readonly look: Look;
	readonly setLook: (change: Partial<Look>) => void;
	readonly zen: () => void;
	/** What the reader keeps about their sessions. */
	readonly triage: TriageDesk;
	/** Each listed session's machine and subagents, as far as they were told. */
	readonly agents: ReadonlyMap<string, Agent>;
	readonly matched: ReturnType<typeof useSessionMatches>;
	readonly filter: Filter;
	readonly setFilter: (filter: Filter) => void;
	/** Asks something about a session or creates a project/group/ACP session in a sheet. */
	readonly ask: (asked: Asked) => void;
};

// Keep the desktop rail mounted at split-screen widths. Only crossings of this breakpoint matter.
let mediaQuery: MediaQueryList | undefined;
function halfScreen() {
	mediaQuery ??= matchMedia("(max-width: 1024px)");
	return mediaQuery;
}
function watchWidth(change: () => void) {
	const media = halfScreen();
	media.addEventListener("change", change);
	return () => media.removeEventListener("change", change);
}
const isHalfScreen = () => halfScreen().matches;

export function AscendShell({ route, focus, path }: AppProps<Spot>) {
	useChrome(false);
	const added = useRegistry(AscendViews);
	const views = useMemo(() => [HOME_VIEW, ...(added ?? [])], [added]);
	const pi = usePi();
	const rawSessions = useSessions(pi);
	const acp = useAcpSessions(pi);
	const acpProv = useAcpProviders(pi);
	const fleet = useFleetStatus(pi);
	const triage = useTriage();
	const sessions = useMemo<Sessions>(
		() =>
			triage.btwSessionIds.size === 0
				? rawSessions
				: {
						...rawSessions,
						rows: rawSessions.rows.filter((row) => !triage.btwSessionIds.has(row.id)),
						projects: rawSessions.projects
							.map((project) => ({
								...project,
								sessions: project.sessions.filter((row) => !triage.btwSessionIds.has(row.id)),
							}))
							.filter((project) => project.sessions.length > 0),
					},
		[rawSessions, triage.btwSessionIds],
	);
	const sessionById = useMemo(
		() => new Map<string, Session>(sessions.rows.map((row) => [row.id, row])),
		[sessions.rows],
	);
	// Event handlers need the latest committed summary. A changed row needn't recreate every view callback.
	const latest = useRef(sessionById);
	useLayoutEffect(() => {
		latest.current = sessionById;
	}, [sessionById]);
	const { agents, watch } = useAgents(sessions.rows);
	const [filter, setFilter] = useActiveFilter();
	const matched = useSessionMatches({ pi, sessions, triage, agents, fleet, filter, acpSessions: acp.items });
	useSnoozeWake(rawSessions.rows, triage, matched.now, acp.items);
	const [asked, setAsked] = useState<Asked>();
	const [paletteOpen, setPaletteOpen] = useState(false);
	const [mobile] = usePreference(MobileLayout);
	const [density] = usePreference(ChatDensity);
	const [look, saveLook] = usePreference(LookPreference);
	const save = useAction();
	const [zen, setZen] = useState(false);
	const narrow = useNarrowViewport();
	const drawer = useSheet();
	const edge = useRef<{ x: number; y: number; time: number; closing: boolean } | null>(null);
	const { value: spot, go: move } = route;
	useTheme(look);
	const at = spotAt(spot, focus, path);
	// Keep the desktop sidebar persistent across Home, Feed, Projects, Fleet, and sessions (only fold when compact or toggled).
	const compact = useSyncExternalStore(watchWidth, isHalfScreen);
	const railKey = `${compact}:${narrow}`;
	const [override, setOverride] = useState<{ view: string; open: boolean }>();
	if (override && override.view !== railKey) setOverride(undefined);
	const sidebarOpen = override?.view === railKey ? override.open : !compact;
	const toggleSidebar = () => {
		if (narrow) {
			if (drawer.isOpen("sidebar")) drawer.close();
			else drawer.open("sidebar");
		} else setOverride({ view: railKey, open: !sidebarOpen });
	};
	const preHold = usePreHold();
	const prepare = useCallback(
		(id: SessionId, helper?: ReturnType<typeof shownHelper>) => {
			prepareSession(preHold, id, latest.current.get(id)?.row, helper);
		},
		[preHold],
	);
	const go = useCallback(
		(next: Spot) => {
			const id = shownSession(next);
			// Covers shortcuts, commands and embedded views too. A row press already started these same shared holds.
			if (id !== undefined) prepare(id, shownHelper(next));
			// A piece change on /w/... retains that focus (even Home would show the old session again).
			// A page step also closes open sheets in the same history operation.
			if (focus !== null) navigate(homePath(ascendRoute.format(next), AscendApp));
			else move(next);
		},
		[prepare, focus, move],
	);
	const shell: Shell = {
		spot: at,
		go,
		views,
		sessions,
		sessionById,
		prepare,
		acpSessions: acp.items,
		acpProviders: acpProv.providers,
		fleet,
		pi,
		look,
		setLook: (change) => void save.overlap((ctx) => saveLook({ ...look, ...change }, ctx)),
		zen: () => setZen(true),
		triage,
		agents,
		matched,
		filter,
		setFilter,
		ask: setAsked,
	};
	const shown = shownSession(at);
	const shownAcpItem = shownAcp(at, pi);
	const activeAcp = shownAcpItem && acp.items.find((item) => item.id === shownAcpItem.thing);
	const phoneSession = narrow && !zen && (shown !== undefined || shownAcpItem !== undefined);
	const [expanded, setExpanded] = useState(false);
	const [reading, setReading] = useState(false);
	const mainRef = useRef<HTMLElement>(null);
	const routeKey = phoneSession ? `${shown ?? shownAcpItem?.thing}:${at.piece.join("/")}` : "";
	const [lastRoute, setLastRoute] = useState(routeKey);
	if (lastRoute !== routeKey) {
		setLastRoute(routeKey);
		setExpanded(false);
		setReading(false);
	}
	const collapsed = phoneSession && !expanded;
	const compactHead = collapsed && mobile.header;
	const readMode = collapsed && mobile.reading && reading;
	const thread = shown === undefined ? undefined : sessionById.get(shown);

	const activeTabId = shown ?? (shownAcpItem?.thing as unknown as SessionId | undefined);
	const tabSpot = (id: SessionId): Spot => {
		const acpMatch = acp.items.find((item) => item.id === (id as unknown as ThingId));
		return acpMatch === undefined ? sessionSpot(id) : acpSpot(acpMatch.id, acpMatch.workspace);
	};
	const read = useEffectEvent((session: SessionId) => {
		if (triage.of.get(session)?.unread === true) triage.set({ session, unread: false });
	});
	useEffect(() => {
		if (shown !== undefined) read(shown);
		else if (shownAcpItem !== undefined) read(shownAcpItem.thing as unknown as SessionId);
	}, [shown, shownAcpItem]);
	// Instant keyboard flow: focus the session composer when switching threads on desktop.
	useEffect(() => {
		if (narrow || (shown === undefined && shownAcpItem === undefined)) return;
		const frame = requestAnimationFrame(() => {
			const active = document.activeElement;
			if (
				active !== null &&
				active !== document.body &&
				active !== document.documentElement &&
				!active.closest("aside, header")
			)
				return;
			mainRef.current
				?.querySelector<HTMLElement>("[data-message], [data-acp-prompt-input]")
				?.focus({ preventScroll: true });
		});
		return () => cancelAnimationFrame(frame);
	}, [narrow, shown, shownAcpItem]);
	useCommand(OpenHomeCommand, () => go(HOME));
	useCommand(NewSessionCommand, () => go({ view: "new", piece: [] }));
	useCommand(ToggleSidebarCommand, zen ? undefined : toggleSidebar);
	useCommand(ToggleZenCommand, () => setZen((was) => !was));
	useCommand(
		CloseTabCommand,
		activeTabId !== undefined && triage.tabs.includes(activeTabId)
			? () => {
					const next = tabFrom(triage.tabs, activeTabId, 1);
					triage.set({ session: activeTabId, tab: false });
					if (next !== undefined && next !== activeTabId) go(tabSpot(next));
				}
			: undefined,
	);
	useCommand(
		PrevTabCommand,
		triage.tabs.length > 0
			? () => {
					const next = tabFrom(triage.tabs, activeTabId, -1);
					if (next !== undefined) go(tabSpot(next));
				}
			: undefined,
	);
	useCommand(
		NextTabCommand,
		triage.tabs.length > 0
			? () => {
					const next = tabFrom(triage.tabs, activeTabId, 1);
					if (next !== undefined) go(tabSpot(next));
				}
			: undefined,
	);
	useCommand(FocusSearchCommand, () => {
		if (zen) setZen(false);
		if (narrow) drawer.open("sidebar");
		else setOverride({ view: railKey, open: true });
		requestAnimationFrame(() => {
			const input = document.querySelector<HTMLInputElement>('aside [aria-label="Search sessions"]');
			input?.focus();
			input?.select();
		});
	});
	useCommand(OpenSettingsCommand, () => go(ALL_SETTINGS));
	useCommand(CommandPaletteCommand, () => setPaletteOpen((was) => !was));
	useCommand(NextWaitingCommand, () => {
		const waitingSpots: Spot[] = [
			...sessions.rows.filter((s) => s.state === "waiting" || s.state === "failed").map((s) => sessionSpot(s.id)),
			...acp.items
				.filter((item) => {
					const s = acpStatusToState(item.status);
					return s === "waiting" || s === "failed";
				})
				.map((item) => acpSpot(item.id, item.workspace)),
		];
		if (waitingSpots.length === 0) return;
		const currentKey = `${at.view}:${at.piece[0] ?? ""}`;
		const idx = waitingSpots.findIndex((s) => `${s.view}:${s.piece[0] ?? ""}` === currentKey);
		const next = waitingSpots[(idx + 1) % waitingSpots.length];
		if (next !== undefined) go(next);
	});
	useCommand(NewAcpSessionCommand, () => setAsked({ kind: "acp" }));
	// Allow Cmd+K / Ctrl+K for Command Palette, and Alt+ArrowUp/Down to step through sidebar threads.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.target instanceof Element && event.target.closest(".xterm")) return;
			if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
				event.preventDefault();
				setPaletteOpen((was) => !was);
				return;
			}
			if (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
				if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
				const items = [
					...document.querySelectorAll<HTMLButtonElement>("aside [data-ascend-session], aside [data-ascend-acp]"),
				];
				if (items.length === 0) return;
				event.preventDefault();
				const cur = items.findIndex((el) => el.getAttribute("aria-current") === "page");
				const delta = event.key === "ArrowDown" ? 1 : -1;
				const next = cur === -1 ? (delta > 0 ? 0 : items.length - 1) : (cur + delta + items.length) % items.length;
				items[next]?.click();
				items[next]?.scrollIntoView({ block: "nearest" });
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	const viewCommands = views.flatMap((view) =>
		view.id !== "home" && view.command !== undefined ? (
			<ViewCommand command={view.command} key={view.id} onRun={() => go({ view: view.id, piece: [] })} />
		) : (
			[]
		),
	);
	const main = <Main focus={focus} route={route} shell={shell} />;
	return (
		<div
			className={styles.app}
			onTouchStartCapture={(e) => {
				edge.current = null;
				if (!narrow || zen || e.touches.length !== 1) return;
				const closing = drawer.isOpen("sidebar");
				const t = e.touches[0];
				if (
					!t ||
					(!closing && t.clientX > 40) ||
					!(e.target instanceof Element) ||
					(closing ? !e.target.closest("[data-ascend-drawer]") : !e.currentTarget.contains(e.target)) ||
					e.target.closest(
						"input,textarea,select,[contenteditable=true],canvas,[role=dialog]:not([data-ascend-drawer]),[role=menu],.xterm",
					)
				)
					return;
				edge.current = { x: t.clientX, y: t.clientY, time: e.timeStamp, closing };
			}}
			onTouchMoveCapture={(e) => {
				const start = edge.current,
					t = e.touches[0];
				if (
					start &&
					(!t ||
						e.touches.length !== 1 ||
						Math.abs(t.clientY - start.y) > 40 ||
						(start.closing ? t.clientX > start.x + 10 : t.clientX < start.x - 10))
				)
					edge.current = null;
			}}
			onTouchCancelCapture={() => {
				edge.current = null;
			}}
			onTouchEndCapture={(e) => {
				const start = edge.current,
					t = e.changedTouches[0];
				edge.current = null;
				if (!start || !t || !narrow || zen || e.timeStamp - start.time > 650) return;
				const dx = (t.clientX - start.x) * (start.closing ? -1 : 1);
				if (dx < 64 || dx <= 2 * Math.abs(t.clientY - start.y)) return;
				if (start.closing) {
					if (drawer.isOpen("sidebar")) drawer.close();
				} else drawer.open("sidebar");
			}}
			data-chat-density={density}
			data-ascend-zen={zen ? "" : undefined}
			data-ascend={at.view}
			data-design="ridge"
		>
			{viewCommands}
			{watch}
			{acp.watch}
			{acpProv.watch}
			{fleet.watch}
			<Dialogs asked={asked} onClose={() => setAsked(undefined)} shell={shell} />
			{narrow ? (
				<Drawer.Root
					onOpenChange={(open) => (open ? undefined : drawer.close())}
					open={!zen && drawer.isOpen("sidebar")}
					swipeDirection="left"
				>
					<Drawer.Portal>
						<Drawer.Backdrop />
						<Drawer.Viewport>
							<Drawer.Popup data-ascend-drawer="" aria-label="Ascend" className={styles.drawer}>
								<Sidebar shell={shell} />
							</Drawer.Popup>
						</Drawer.Viewport>
					</Drawer.Portal>
				</Drawer.Root>
			) : (
				<Sidebar hidden={zen || !sidebarOpen} shell={shell} />
			)}
			{!narrow && sidebarOpen && !zen ? <SidebarResize shell={shell} /> : null}
			<div
				className={styles.column}
				data-mobile-thread={phoneSession ? "" : undefined}
				data-condensed={compactHead ? "" : undefined}
				data-hide-tabs={collapsed && mobile.tabs ? "" : undefined}
				data-hide-tasks={collapsed && mobile.tasks ? "" : undefined}
				data-adaptive={collapsed && mobile.adaptive ? "" : undefined}
				data-reading={readMode ? "" : undefined}
				data-manual-reply={readMode && !mobile.restore ? "" : undefined}
				data-hide-usage={collapsed && !mobile.usage ? "" : undefined}
			>
				{zen ? null : (
					<header className={styles.top}>
						<button
							aria-label="Views and sessions"
							aria-expanded={narrow ? drawer.isOpen("sidebar") : sidebarOpen}
							className={styles.icon}
							title="Toggle sidebar (Alt+Shift+B)"
							onClick={toggleSidebar}
							type="button"
						>
							<MenuIcon />
						</button>
						{phoneSession ? (
							<button
								type="button"
								className={styles.threadToggle}
								aria-label={expanded ? "Collapse thread controls" : "Show thread controls"}
								aria-expanded={expanded}
								onClick={() => {
									setExpanded(!expanded);
									setReading(false);
								}}
							>
								<span>{thread?.name || activeAcp?.name || "Session"}</span>
								<ExpandMoreIcon />
							</button>
						) : null}
						{!compactHead ? (
							<>
								<button
									aria-label="Home"
									aria-current={at.view === "home" ? "page" : undefined}
									className={styles.icon}
									data-ascend-home-button=""
									title="Home (Alt+H)"
									onClick={() => go(HOME)}
									type="button"
								>
									<HomeIcon />
								</button>
								<Title shell={shell} />
								<span className={styles.gap} />
								<ViewsMenu onOpenChange={setPaletteOpen} open={paletteOpen} shell={shell} side="bottom">
									<SearchIcon />
									{narrow ? null : (
										<>
											<span>Jump…</span>
											<kbd className={styles.kbd}>
												{typeof navigator !== "undefined" &&
												/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)
													? "⌘K"
													: "Ctrl+K"}
											</kbd>
										</>
									)}
								</ViewsMenu>
							</>
						) : thread ? (
							<SessionMenu session={thread} shell={shell} />
						) : activeAcp ? (
							<AcpSessionMenu item={activeAcp} shell={shell} />
						) : null}
					</header>
				)}
				{zen || compactHead ? null : <Tabs shell={shell} />}
				<main
					ref={mainRef}
					className={styles.main}
					onScrollCapture={(e) => {
						if (
							!collapsed ||
							!mobile.reading ||
							!(e.target instanceof HTMLElement) ||
							!e.target.matches("[data-transcript-scroller], [data-acp-transcript]")
						)
							return;
						const scroller = e.target;
						const away = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
						if (away <= 16 && mobile.restore) setReading(false);
						else if (
							away > 190 &&
							mainRef.current?.querySelector(
								"[data-composer][data-empty]:not([data-keyboard-up]), [data-acp-empty]:not(:focus-within)",
							) &&
							(window.innerHeight > 380 || !mainRef.current.querySelector("[data-message]:focus"))
						)
							setReading(true);
					}}
					onFocusCapture={(e) => {
						if (readMode && e.target.closest("[data-composer], [data-acp-composer]")) setReading(false);
					}}
				>
					{main}
					{readMode ? (
						<button
							type="button"
							className={styles.reply}
							aria-label="Show composer"
							onClick={() => {
								const editor = mainRef.current?.querySelector<HTMLElement>(
									"[data-message], [data-acp-prompt-input]",
								);
								setReading(false);
								requestAnimationFrame(() => editor?.focus({ preventScroll: true }));
							}}
						>
							<EditIcon />
						</button>
					) : null}
				</main>
				{zen ? (
					<button className={styles.exitZen} onClick={() => setZen(false)} type="button">
						Exit Zen
					</button>
				) : narrow ? (
					collapsed && mobile.navigation ? null : (
						<PhoneBar shell={shell} />
					)
				) : null}
			</div>
		</div>
	);
}

function ViewCommand({ command, onRun }: { readonly command: Command; readonly onRun: () => void }) {
	useCommand(command, onRun);
	return null;
}

// The placed frame already keys itself by session. Leave its focus, transcript and draft lifecycle to Pi.
const SessionFrameView = memo(function SessionFrameView({ session }: { readonly session: SessionId }) {
	return (
		<MeasuredSession session={session}>
			<SessionFrame session={session} />
		</MeasuredSession>
	);
});

function watchViewport(change: () => void) {
	window.addEventListener("resize", change);
	return () => window.removeEventListener("resize", change);
}
const viewportWidth = () => window.innerWidth;

function preview(node: HTMLDivElement, value: number) {
	node.parentElement?.style.setProperty("--ascend-sidebar-width", `${value}px`);
	node.setAttribute("aria-valuenow", String(value));
}

function SidebarResize({ shell }: { shell: Shell }) {
	const viewport = useSyncExternalStore(watchViewport, viewportWidth);
	const max = sidebarWidthOf(SIDEBAR_MAX, viewport);
	const width = sidebarWidthOf(shell.look.sidebarWidth, viewport);
	const handle = useRef<HTMLDivElement>(null);
	const drag = useRef<{ id: number; x: number; start: number; live: number } | null>(null);

	useLayoutEffect(() => {
		const node = handle.current;
		if (!node) return;
		const parent = node.parentElement;
		preview(node, width);
		return () => {
			parent?.style.removeProperty("--ascend-sidebar-width");
		};
	}, [width]);

	function commit(node: HTMLDivElement, value: number) {
		preview(node, sidebarWidthOf(value, viewport));
		if (value !== (shell.look.sidebarWidth ?? SIDEBAR_DEFAULT)) shell.setLook({ sidebarWidth: value });
	}

	return (
		// biome-ignore lint/a11y/useSemanticElements: A focusable splitter controls the sidebar width.
		<div
			ref={handle}
			className={styles.sidebarResize}
			role="separator"
			tabIndex={0}
			aria-orientation="vertical"
			aria-label="Resize sidebar"
			aria-valuemin={SIDEBAR_MIN}
			aria-valuemax={max}
			aria-valuenow={width}
			title="Drag to resize sidebar. Double-click to reset."
			onPointerDown={(event) => {
				if (event.button !== 0 || !event.isPrimary || drag.current) return;
				event.currentTarget.setPointerCapture(event.pointerId);
				drag.current = { id: event.pointerId, x: event.clientX, start: width, live: width };
				event.currentTarget.dataset.dragging = "";
			}}
			onPointerMove={(event) => {
				const active = drag.current;
				if (active?.id !== event.pointerId) return;
				active.live = sidebarWidthOf(active.start + event.clientX - active.x, window.innerWidth);
				preview(event.currentTarget, active.live);
			}}
			onPointerUp={(event) => {
				const active = drag.current;
				if (active?.id !== event.pointerId) return;
				drag.current = null;
				delete event.currentTarget.dataset.dragging;
				if (active.live !== active.start) commit(event.currentTarget, active.live);
			}}
			onLostPointerCapture={(event) => {
				if (drag.current?.id !== event.pointerId) return;
				drag.current = null;
				delete event.currentTarget.dataset.dragging;
				preview(event.currentTarget, width);
			}}
			onPointerCancel={(event) => {
				if (event.currentTarget.hasPointerCapture(event.pointerId))
					event.currentTarget.releasePointerCapture(event.pointerId);
			}}
			onDoubleClick={(event) => commit(event.currentTarget, SIDEBAR_DEFAULT)}
			onKeyDown={(event) => {
				if (drag.current) return;
				let value: number;
				switch (event.key) {
					case "ArrowLeft":
					case "ArrowRight":
						value = sidebarWidthOf(
							Number(event.currentTarget.getAttribute("aria-valuenow")) + (event.key === "ArrowLeft" ? -16 : 16),
							viewport,
						);
						break;
					case "Home":
						value = SIDEBAR_MIN;
						break;
					case "End":
						value = max;
						break;
					case "Enter":
					case "0":
						value = SIDEBAR_DEFAULT;
						break;
					default:
						return;
				}
				event.preventDefault();
				commit(event.currentTarget, value);
			}}
		/>
	);
}

/** What shows, by its view. */
function Main({ shell, route, focus }: Pick<AppProps<Spot>, "route" | "focus"> & { readonly shell: Shell }): ReactNode {
	const { spot, go, views, pi } = shell;
	const session = shownSession(spot);
	const helper = shownHelper(spot);
	if (session !== undefined)
		return (
			<InlineLaunch shell={shell}>
				{helper !== undefined ? (
					<Talk conversation={helper} key={`${session}:${helper}`} session={session} />
				) : (
					<SessionFrameView session={session} />
				)}
			</InlineLaunch>
		);
	const acp = shownAcp(spot, pi);
	if (acp !== undefined) return <AcpFrame key={acp.thing} workspace={acp.workspace} thing={acp.thing} />;
	if (spot.view === "settings") return <SettingsView focus={focus} pi={pi} spot={spot} go={go} />;
	if (spot.view === "new") return <NewSession shell={shell} />;
	const view = views.find(({ id }) => id === spot.view);
	if (view === undefined || view.id === "home") return <Home shell={shell} />;
	return (
		<RegisteredView
			{...(view.usesThreads ? { threads: viewThreads(shell) } : {})}
			view={view}
			spot={spot}
			route={route}
			go={go}
			prepare={shell.prepare}
		/>
	);
}

// A native conversation cannot become an ACP session. Open the existing ACP start form instead.
function InlineLaunch({ shell, children }: { shell: Shell; children: ReactNode }) {
	const [pick, setPick] = useState<AcpLaunchPick>();
	const route = shell.spot.piece.join("/");
	const [lastRoute, setLastRoute] = useState(route);
	if (lastRoute !== route) {
		setLastRoute(route);
		setPick(undefined);
	}
	const providers = shell.acpProviders;
	const bridge = useMemo<AcpPickerBridge>(
		() => ({
			providers,
			active: undefined,
			inlineOnly: true,
			onPickAcp: setPick,
			onClearAcp: () => setPick(undefined),
		}),
		[providers],
	);
	return pick ? (
		<div className={`${styles.scroll} ${styles.start}`}>
			<div className={styles.startInner}>
				<AcpStartComposer
					models={providers.find((p) => p.providerId === pick.providerId)?.models}
					pi={shell.pi}
					pick={pick}
					onBack={() => setPick(undefined)}
					onPickChange={setPick}
					onStarted={(thing, workspace) => shell.go(acpSpot(thing, workspace))}
				/>
			</div>
		</div>
	) : (
		<AcpPickerBridgeContext.Provider value={bridge}>{children}</AcpPickerBridgeContext.Provider>
	);
}
const AcpFrame = memo(function AcpFrame({
	workspace,
	thing,
}: {
	readonly workspace: WorkspaceId;
	readonly thing: ThingId;
}) {
	return (
		<div className={styles.acpMain}>
			<HostedView onPiece={() => {}} piece={[]} target={{ kind: "thing", workspace, thing }} view={AcpSessionView} />
		</div>
	);
});

const RegisteredView = memo(function RegisteredView({
	view,
	spot,
	route: { go: push, replace },
	threads,
	go,
	prepare,
}: Pick<Shell, "spot" | "go" | "prepare"> &
	Pick<AppProps<Spot>, "route"> &
	Pick<AscendViewProps, "threads"> & { readonly view: AscendView }) {
	const View = view.component;
	const openSession = useCallback((id: SessionId) => go(sessionSpot(id)), [go]);
	const openAcp = useCallback((thing: ThingId, workspace: WorkspaceId) => go(acpSpot(thing, workspace)), [go]);
	const onPiece = useCallback<AscendViewProps["onPiece"]>(
		(piece, how) => (how === "push" ? push : replace)({ view: view.id, piece: [...piece] }),
		[push, replace, view.id],
	);
	return (
		<View
			{...(threads ? { threads } : {})}
			onPiece={onPiece}
			openAcp={openAcp}
			openSession={openSession}
			prepareSession={prepare}
			piece={spot.piece}
		/>
	);
});

/** Settings: of a workspace (`/settings/workspace/<id>`), a thing (`/settings/thing/<ws>/<thing>` or `/settings/<thing>`), else focused or Pi's own. */
const SettingsView = memo(function SettingsView({
	pi,
	spot,
	go,
	focus,
}: Pick<AppProps<Spot>, "focus"> & Pick<Shell, "pi" | "spot" | "go">) {
	const [at, second, third] = spot.piece;
	const uuid = /^[0-9a-f-]{36}$/;
	const target: Parameters<typeof Settings>[0]["target"] =
		at === "workspace" && second !== undefined && uuid.test(second)
			? { kind: "workspace", workspace: second as WorkspaceId }
			: at === "thing" && second !== undefined && third !== undefined && uuid.test(second) && uuid.test(third)
				? { kind: "thing", workspace: second as WorkspaceId, thing: third as ThingId }
				: at !== undefined && uuid.test(at)
					? { kind: "thing", workspace: pi, thing: at as ThingId }
					: at === undefined && (focus?.kind === "thing" || focus?.kind === "workspace")
						? focus
						: { kind: "workspace", workspace: pi };
	const id = target.kind === "thing" ? target.thing : target.workspace;
	return (
		<div className={styles.scroll}>
			{id === pi ? null : (
				<button className={styles.allSettings} onClick={() => go(ALL_SETTINGS)} type="button">
					<ArrowBackIcon /> All of Pi's settings
				</button>
			)}
			<Settings key={id} target={target} />
		</div>
	);
});

/** `/new/<session>`: nested under that one once it starts; also supports picking an ACP provider tab. */
function NewSession({ shell }: { readonly shell: Shell }) {
	const id = shell.spot.piece[0];
	const parent = shell.sessionById.get(id);
	return (
		<div className={`${styles.scroll} ${styles.start}`}>
			<Wallpaper look={shell.look} />
			<div className={styles.startInner}>
				{id !== undefined && parent === undefined ? (
					<p className={styles.nestNote}>Parent session unavailable. Open it before starting a nested session.</p>
				) : (
					<>
						<header className={styles.startHeading}>
							<h2>New session</h2>
							{parent ? (
								<p>
									Nested under <b>{parent.name}</b>
								</p>
							) : null}
						</header>
						<SessionLauncher key={id ?? "new"} shell={shell} parent={parent} />
					</>
				)}
			</div>
		</div>
	);
}

/** The name of what shows, with subtle project + environment context pills and quick session menu. */
function Title({ shell }: { readonly shell: Shell }) {
	const { spot, views, sessionById, acpSessions, agents, fleet, pi } = shell;
	const session = shownSession(spot);
	const acp = shownAcp(spot, pi);
	const row = session === undefined ? undefined : sessionById.get(session);
	const acpRow = acp === undefined ? undefined : acpSessions.find(({ id }) => id === acp.thing);
	const helper = agents.get(session ?? "")?.helpers.find(({ key }) => key === shownHelper(spot));
	const sessionMachine = session === undefined ? undefined : agents.get(session)?.machine;
	const thisDeviceList = useThings(pi, { kind: ThisDevice });
	const thisDeviceId =
		thisDeviceList.kind === "ready" ? (thisDeviceList.rows[0]?.thing as string | undefined) : undefined;
	const machineTarget = useTargetNames(
		useMemo(
			() => ({ workspaces: [], things: sessionMachine ? ([sessionMachine] as never[]) : [] }),
			[sessionMachine],
		),
	);
	const boundBox = sessionMachine === undefined ? undefined : fleet.boxes.find((box) => box.id === sessionMachine);
	const remoteHostName =
		boundBox === undefined && sessionMachine !== undefined && sessionMachine !== thisDeviceId
			? machineTarget.things.get(sessionMachine as never)?.name
			: undefined;
	const waking = useAction();
	const view = views.find(({ id }) => id === spot.view);
	const Icon = acp !== undefined ? SmartToyIcon : session === undefined ? (view?.icon ?? ForumIcon) : ForumIcon;
	const hasProject =
		row !== undefined && row.project !== pi && row.projectName !== "" && row.projectName !== "No project";
	const name =
		acp !== undefined
			? acpRow === undefined
				? "ACP Session"
				: `${acpRow.name} · ${acpHarnessLabel(acpRow.harness)}`
			: session !== undefined
				? (helper?.name ?? row?.name ?? "Session")
				: (view?.label ?? (spot.view === "settings" ? "Settings" : "New session"));
	const vmLive = boundBox !== undefined && (boundBox.cloudState === "running" || boundBox.status === "ready");
	const vmPaused =
		boundBox !== undefined && (boundBox.cloudState === "suspended" || boundBox.cloudState === "stopped");
	return (
		<>
			<h1 className={styles.title} data-ascend-title="">
				{spot.view === "home" || session !== undefined ? null : <Icon />}
				<span title={name}>{name}</span>
				{hasProject ? <small className={styles.titleProject}>{row.projectName}</small> : null}
			</h1>
			{row === undefined ? null : (
				<>
					<SessionMenu session={row} shell={shell} />
					{vmPaused ? (
						<button
							className={styles.vmPausedPill}
							data-ascend-vm-paused={boundBox.id}
							aria-label={waking.pending ? "Resuming VM" : "VM paused: resume"}
							disabled={waking.pending || boundBox.wake === undefined}
							onClick={() => {
								if (boundBox.wake) void waking.run((ctx) => boundBox.wake!(ctx));
							}}
							title={`${boundBox.name} is paused. Click to resume now.`}
							type="button"
						>
							<i className={styles.envDot} data-state="paused" />
							<span>{waking.pending ? "Resuming…" : `${boundBox.name} · Wake`}</span>
						</button>
					) : boundBox !== undefined ? (
						<span className={styles.titleEnv} title={`Running on InstaBox VM: ${boundBox.name}`}>
							<i className={styles.envDot} data-state={vmLive ? "live" : "paused"} />
							{boundBox.name}
						</span>
					) : remoteHostName !== undefined ? (
						<span className={styles.titleEnv} title={`Remote host: ${remoteHostName}`}>
							<ComputerIcon />
							{remoteHostName}
						</span>
					) : null}
				</>
			)}
			{acpRow === undefined ? null : <AcpSessionMenu item={acpRow} shell={shell} />}
		</>
	);
}

/** Mobile triage bottom bar: strictly Home / Feed / Session (3 high-value tabs, zero chrome bloat). */
function PhoneBar({ shell }: { readonly shell: Shell }) {
	const { spot, go, views, sessions, acpSessions } = shell;
	const hasFeed = views.some((v) => v.id === "feed");
	const waiting =
		sessions.rows.filter(({ state }) => state === "waiting" || state === "failed").length +
		acpSessions.filter(({ status }) => {
			const s = acpStatusToState(status);
			return s === "waiting" || s === "failed";
		}).length;
	const lastPi = sessions.rows[0];
	const lastAcp = acpSessions[0];
	const latestSpot: Spot =
		lastPi !== undefined
			? sessionSpot(lastPi.id)
			: lastAcp !== undefined
				? acpSpot(lastAcp.id, lastAcp.workspace)
				: HOME;
	const tab = (label: string, icon: ReactNode, to: Spot, on: boolean, badge?: number) => (
		<button
			aria-current={on ? "page" : undefined}
			onClick={() => go(to)}
			onPointerDown={(event) => {
				const id = shownSession(to);
				if (event.button === 0 && id !== undefined) shell.prepare(id);
			}}
			type="button"
		>
			{icon}
			<span>
				{label}
				{badge !== undefined && badge > 0 ? ` (${badge})` : ""}
			</span>
		</button>
	);
	return (
		<nav aria-label="Ascend" className={styles.phoneBar} data-ascend-bar="">
			{tab("Home", <HomeIcon />, HOME, spot.view === "home")}
			{hasFeed ? tab("Feed", <ViewAgendaIcon />, { view: "feed", piece: [] }, spot.view === "feed", waiting) : null}
			{tab("Session", <ForumIcon />, latestSpot, spot.view === "session" || spot.view === "acp")}
		</nav>
	);
}

/** Applies Ascend's palette and user-chosen custom theme tokens while Ascend is mounted. */
function useTheme(look: Look): void {
	useLayoutEffect(() => {
		const root = document.documentElement;
		root.dataset.ascendShell = "";
		return () => {
			delete root.dataset.ascendShell;
		};
	}, []);
	useLayoutEffect(() => {
		const root = document.documentElement;
		const vars = appearanceVarsOf(look);
		for (const key of MANAGED_APPEARANCE_VARS) {
			const value = vars[key];
			if (value !== undefined) root.style.setProperty(key, value);
			else root.style.removeProperty(key);
		}
		return () => {
			for (const key of MANAGED_APPEARANCE_VARS) root.style.removeProperty(key);
		};
	}, [look]);
}
