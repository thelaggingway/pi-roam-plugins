// Ascend: one window around everything. The sidebar lists the views and the sessions, the bar at the top names what
// shows and has Views and Layout at its end, the main area shows one view, and the foot says what is going on. Every
// plugin's view is drawn in here (`AscendViews`), so moving between them never leaves the window.

import { Drawer } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type SessionId, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	type AppProps,
	AppsIcon,
	ArrowBackIcon,
	ForumIcon,
	HomeIcon,
	LayersIcon,
	MenuIcon,
	PageConnection,
	Settings,
	useAction,
	useNarrowViewport,
	useRegistry,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useChrome } from "@earendil-works/pi-roam/v1/web/chrome";
import { SessionFrame, StartComposer } from "@earendil-works/pi-roam/v1/web/coding";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { type ReactNode, useEffect, useEffectEvent, useMemo, useState } from "react";
import { type Sessions, usePi, useSessions } from "../shared/sessions/sessions.ts";
import { Talk } from "../shared/sessions/talk.tsx";
import { type Agent, useAgents } from "./agents.tsx";
import styles from "./ascend.module.css";
import { type AscendView, AscendViews } from "./contract.web.ts";
import { type Asked, Dialogs } from "./dialogs.tsx";
import { Home } from "./home.tsx";
import { type Look, LookPreference, lookLabel, type SceneKey, sceneOfLook } from "./look.ts";
import { LayoutMenu, ViewsMenu } from "./menus.tsx";
import { ALL_SETTINGS, HOME, type Spot, sessionSpot, shownHelper, shownSession } from "./route.ts";
import { sceneOf } from "./scenery.ts";
import { Scene } from "./scenes.tsx";
import { SessionMenu } from "./session-menu.tsx";
import { Sidebar } from "./sidebar.tsx";
import { Tabs } from "./tabs.tsx";
import { type Filter, NO_FILTER, tabFrom } from "./tree.ts";
import { type TriageDesk, useTriage } from "./use-triage.ts";

/** Home as a view among the others: the first everywhere. */
const HOME_VIEW: AscendView = {
	id: "home",
	label: "Home",
	description: "Start work, see what waits on you",
	icon: HomeIcon,
	key: "KeyH",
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
	/** Pi's own id: `PI_WORKSPACE` stands for it in a few lists only. "" until known. */
	readonly pi: WorkspaceId;
	readonly look: Look;
	readonly setLook: (change: Partial<Look>) => void;
	readonly zen: () => void;
	/** What the reader keeps about their sessions. */
	readonly triage: TriageDesk;
	/** Each listed session's machine and subagents, as far as they were told. */
	readonly agents: ReadonlyMap<string, Agent>;
	readonly filter: Filter;
	readonly setFilter: (filter: Filter) => void;
	/** Asks something about a session in a sheet. */
	readonly ask: (asked: Asked) => void;
};

export function AscendShell({ route, focus }: AppProps<Spot>) {
	useChrome(false);
	const added = useRegistry(AscendViews);
	const views = useMemo(() => [HOME_VIEW, ...(added ?? [])], [added]);
	const pi = usePi();
	const sessions = useSessions(pi);
	const triage = useTriage();
	const { agents, watch } = useAgents(sessions.rows);
	const [filter, setFilter] = useState(NO_FILTER);
	const [asked, setAsked] = useState<Asked>();
	const [look, saveLook] = usePreference(LookPreference);
	const save = useAction();
	const [zen, setZen] = useState(false);
	const narrow = useNarrowViewport();
	const drawer = useSheet();
	const { value: spot, go: move } = route;
	useTheme(sceneOfLook(look));
	// A session's address opened in Ascend (a link, a search) shows that session, not Home.
	const focused = focus?.kind === "workspace" && focus.workspace !== pi ? focus.workspace : undefined;
	const at = spot.view === "home" && focused !== undefined ? sessionSpot(focused as SessionId) : spot;
	const go = (next: Spot) => {
		drawer.close();
		move(next);
	};
	const shell: Shell = {
		spot: at,
		go,
		views,
		sessions,
		pi,
		look,
		setLook: (change) => void save.overlap((ctx) => saveLook({ ...look, ...change }, ctx)),
		zen: () => setZen(true),
		triage,
		agents,
		filter,
		setFilter,
		ask: setAsked,
	};
	const shown = shownSession(at);
	const read = useEffectEvent((session: SessionId) => {
		if (triage.of.get(session)?.unread === true) triage.set({ session, unread: false });
	});
	// Opened, not marked while it shows: the mark a person just set stays until they come back.
	useEffect(() => {
		if (shown !== undefined) read(shown);
	}, [shown]);
	const pressed = useEffectEvent((event: KeyboardEvent) => {
		if (!event.altKey || event.ctrlKey || event.metaKey) return;
		if (event.code === "KeyZ") setZen(!zen);
		else if (event.code === "KeyN") go({ view: "new", piece: [] });
		else if (event.code === "KeyW") {
			if (shown === undefined || !triage.tabs.includes(shown)) return;
			const next = tabFrom(triage.tabs, shown, 1);
			triage.set({ session: shown, tab: false });
			if (next !== undefined && next !== shown) go(sessionSpot(next));
		} else if (event.code === "BracketLeft" || event.code === "BracketRight") {
			const next = tabFrom(triage.tabs, shown, event.code === "BracketRight" ? 1 : -1);
			if (next === undefined) return;
			go(sessionSpot(next));
		} else {
			const view = views.find((one) => one.key === event.code);
			if (view === undefined) return;
			go({ view: view.id, piece: [] });
		}
		event.preventDefault();
	});
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => pressed(event);
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, []);
	const main = <Main focus={focus} route={route} shell={shell} />;
	if (zen)
		return (
			<div className={styles.app} data-ascend-zen="">
				<main className={styles.main}>{main}</main>
				<button className={styles.exitZen} onClick={() => setZen(false)} type="button">
					Exit Zen
				</button>
			</div>
		);
	return (
		<div className={styles.app} data-design={look.sidebar} data-ascend={at.view}>
			{watch}
			<Dialogs asked={asked} onClose={() => setAsked(undefined)} shell={shell} />
			{narrow ? (
				<Drawer.Root
					onOpenChange={(open) => (open ? undefined : drawer.close())}
					open={drawer.isOpen("sidebar")}
					swipeDirection="left"
				>
					<Drawer.Portal>
						<Drawer.Backdrop />
						<Drawer.Viewport>
							<Drawer.Popup aria-label="Ascend" className={styles.drawer}>
								<Sidebar design={look.sidebar === "vista" ? "ridge" : look.sidebar} shell={shell} />
							</Drawer.Popup>
						</Drawer.Viewport>
					</Drawer.Portal>
				</Drawer.Root>
			) : (
				<Sidebar design={look.sidebar} shell={shell} />
			)}
			<div className={styles.column}>
				<header className={styles.top}>
					{narrow ? (
						<button
							aria-label="Views and sessions"
							className={styles.icon}
							onClick={() => drawer.open("sidebar")}
							type="button"
						>
							<MenuIcon />
						</button>
					) : null}
					<Title shell={shell} />
					<span className={styles.gap} />
					{narrow ? null : (
						<>
							<ViewsMenu shell={shell} side="bottom">
								<AppsIcon />
								Views
							</ViewsMenu>
							<LayoutMenu shell={shell} side="bottom">
								<i className={styles.dot} />
								{lookLabel(look)}
							</LayoutMenu>
						</>
					)}
				</header>
				<Tabs shell={shell} />
				<main className={styles.main}>{main}</main>
				{narrow ? <PhoneBar shell={shell} /> : <StatusBar shell={shell} />}
			</div>
		</div>
	);
}

/** What shows, by its view. */
function Main({ shell, route, focus }: Pick<AppProps<Spot>, "route" | "focus"> & { readonly shell: Shell }): ReactNode {
	const { spot, go, views } = shell;
	const session = shownSession(spot);
	const helper = shownHelper(spot);
	if (session !== undefined && helper !== undefined)
		return <Talk conversation={helper} key={helper} session={session} />;
	if (session !== undefined) return <SessionFrame key={session} session={session} />;
	if (spot.view === "settings") return <SettingsView focus={focus} shell={shell} />;
	if (spot.view === "new") return <NewSession shell={shell} />;
	const view = views.find(({ id }) => id === spot.view);
	if (view === undefined || view.id === "home") return <Home shell={shell} />;
	const View = view.component;
	return (
		<View
			onPiece={(piece, how) => (how === "push" ? route.go : route.replace)({ view: view.id, piece: [...piece] })}
			openSession={(id) => go(sessionSpot(id))}
			piece={spot.piece}
		/>
	);
}

/** Settings: of the thing named (`/settings/<thing>`), else of what the address is on, else Pi's own. */
function SettingsView({ shell: { pi, spot, go }, focus }: Pick<AppProps<Spot>, "focus"> & { readonly shell: Shell }) {
	const [at] = spot.piece;
	const target: Parameters<typeof Settings>[0]["target"] =
		at !== undefined && /^[0-9a-f-]{36}$/.test(at)
			? // Cast: an id's characters, checked; Settings says itself when the reader may not see it.
				{ kind: "thing", workspace: pi, thing: at as ThingId }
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
}

/** `/new/<session>`: nested under that one once it starts. */
function NewSession({ shell: { go, pi, look, spot, sessions, triage } }: { readonly shell: Shell }) {
	const parent = sessions.rows.find(({ id }) => id === spot.piece[0]);
	return pi === PI_WORKSPACE ? null : (
		<div className={`${styles.scroll} ${styles.start}`}>
			<Scene scene={sceneOfLook(look)} />
			{parent === undefined ? null : (
				<p className={styles.nestNote}>
					It will be nested under <b>{parent.name}</b>.
				</p>
			)}
			<StartComposer
				onStarted={(session) => {
					if (parent !== undefined) triage.set({ session, parent: parent.id });
					go(sessionSpot(session));
				}}
				place={parent?.project ?? pi}
			/>
		</div>
	);
}

/** The name of what shows, with the way back to Home. */
function Title({ shell }: { readonly shell: Shell }) {
	const { spot, views, sessions, agents } = shell;
	const session = shownSession(spot);
	const row = session === undefined ? undefined : sessions.rows.find(({ id }) => id === session);
	const helper = agents.get(session ?? "")?.helpers.find(({ key }) => key === shownHelper(spot));
	const view = views.find(({ id }) => id === spot.view);
	const Icon = session === undefined ? (view?.icon ?? ForumIcon) : ForumIcon;
	// A session names itself right below, with its own actions: the bar says only where it is.
	const name =
		session !== undefined
			? (helper?.name ?? row?.projectName ?? "Session")
			: (view?.label ?? (spot.view === "settings" ? "Settings" : "New session"));
	return (
		<>
			<h1 className={styles.title} data-ascend-title="">
				<Icon />
				<span>{name}</span>
			</h1>
			{row === undefined ? null : <SessionMenu session={row} shell={shell} />}
		</>
	);
}

/** The window's foot: the connection, what works, what waits. */
function StatusBar({ shell }: { readonly shell: Shell }) {
	const connection = useRegistry(PageConnection);
	const { rows } = shell.sessions;
	const working = rows.filter(({ state }) => state === "working");
	const waiting = rows.filter(({ state }) => state === "waiting" || state === "failed");
	const online = connection === undefined || connection === "connected";
	return (
		<footer className={styles.status}>
			<span className={styles.inline}>
				<i className={styles.dot} data-tone={online ? "live" : "wait"} />
				{online ? "Connected" : "Reconnecting"}
			</span>
			<span className={styles.gap} />
			<span className={styles.inline} data-tone={working.length > 0 ? "live" : undefined}>
				<i className={styles.dot} data-tone={working.length > 0 ? "live" : undefined} />
				{working.length} working
			</span>
			{waiting[0] === undefined ? null : (
				<button className={styles.need} onClick={() => shell.go(sessionSpot(waiting[0]!.id))} type="button">
					{waiting.length} need you
				</button>
			)}
			<ViewsMenu shell={shell} side="top">
				<AppsIcon />
				{shell.views.find(({ id }) => id === shell.spot.view)?.label ?? "Views"}
			</ViewsMenu>
		</footer>
	);
}

function PhoneBar({ shell }: { readonly shell: Shell }) {
	const { spot, go } = shell;
	const tab = (label: string, icon: ReactNode, to: Spot, on: boolean) => (
		<button aria-current={on ? "page" : undefined} onClick={() => go(to)} type="button">
			{icon}
			{label}
		</button>
	);
	const last = shell.sessions.rows[0];
	return (
		<nav aria-label="Ascend" className={styles.phoneBar} data-ascend-bar="">
			{tab("Home", <HomeIcon />, HOME, spot.view === "home")}
			{tab("Session", <ForumIcon />, last === undefined ? HOME : sessionSpot(last.id), spot.view === "session")}
			{tab("New", <AddIcon />, { view: "new", piece: [] }, spot.view === "new")}
			<ViewsMenu shell={shell} side="top">
				<AppsIcon />
				Views
			</ViewsMenu>
			<LayoutMenu shell={shell} side="top">
				<LayersIcon />
				Layout
			</LayoutMenu>
		</nav>
	);
}

/**
 * Ascend's palette and face on the whole page while it shows, the popovers outside its window included; the scene in
 * the palette's colours, painted again when the scheme changes.
 */
function useTheme(scene: SceneKey): void {
	useEffect(() => {
		const root = document.documentElement;
		root.dataset.yashAscend = "";
		return () => {
			delete root.dataset.yashAscend;
		};
	}, []);
	useEffect(() => {
		const root = document.documentElement;
		root.dataset.yashScene = scene;
		return () => {
			delete root.dataset.yashScene;
		};
	}, [scene]);
	useEffect(() => {
		const root = document.documentElement;
		// The mountains alone are painted; the others are CSS and SVG (`scenes.tsx`).
		if (scene !== "mountains") return;
		let address: string | undefined;
		let round = 0;
		const draw = async () => {
			const mine = ++round;
			const next = await sceneOf(root);
			if (mine !== round || next === undefined) return next === undefined ? undefined : URL.revokeObjectURL(next);
			const before = address;
			address = next;
			root.style.setProperty("--ascend-scene", `url("${next}")`);
			if (before !== undefined) URL.revokeObjectURL(before);
		};
		void draw();
		const scheme = matchMedia("(prefers-color-scheme: dark)");
		const again = () => void draw();
		scheme.addEventListener("change", again);
		const observer = new MutationObserver(again);
		observer.observe(root, { attributes: true, attributeFilter: ["data-color-scheme"] });
		return () => {
			round = -1;
			scheme.removeEventListener("change", again);
			observer.disconnect();
			root.style.removeProperty("--ascend-scene");
			if (address !== undefined) URL.revokeObjectURL(address);
		};
	}, [scene]);
}
