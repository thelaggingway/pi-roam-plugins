// Home in its five designs: the scene, the composer that starts a session, then what waits, what is ready and what
// works. The parts are the same in each; a design only places them, and adds project cards or task shortcuts.

import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { FolderIcon } from "@earendil-works/pi-roam/v1/web";
import { StartComposer } from "@earendil-works/pi-roam/v1/web/coding";
import { useMemo, useRef, useState } from "react";
import type { Session } from "../shared/sessions/sessions.ts";
import styles from "./ascend.module.css";
import { sceneOfLook } from "./look.ts";
import { sessionSpot } from "./route.ts";
import { Scene } from "./scenes.tsx";
import { Row } from "./session-list.tsx";
import type { Shell } from "./shell.tsx";
import { isAway } from "./tree.ts";

const HOUR = 3_600_000;
const WINDOWS = [
	["6h", 6 * HOUR],
	["24h", 24 * HOUR],
	["3d", 72 * HOUR],
	["All", Number.POSITIVE_INFINITY],
] as const;
const TASKS = [
	["Fix a bug", "Fix this bug: "],
	["Build a feature", "Build this feature: "],
	["Write tests", "Write tests for "],
	["Review changes", "Review the uncommitted changes and "],
	["Explain the code", "Explain how this code works: "],
] as const;
/** Rows before "Show more". */
const SHORT = 7;

export function Home({ shell }: { readonly shell: Shell }) {
	const { sessions, look, go, pi, triage } = shell;
	const { projects } = sessions;
	const rows = sessions.rows.filter((session) => !isAway(session, triage.of.get(session.id), Date.now()));
	const [picked, setPlace] = useState<WorkspaceId>();
	const place = picked ?? pi;
	const composer = useRef<HTMLDivElement>(null);
	const waiting = rows.filter(({ state }) => state === "waiting" || state === "failed");
	const working = rows.filter(({ state }) => state === "working");
	const start = (words: string) => {
		const field = composer.current?.querySelector<HTMLElement>("[role=textbox]");
		if (field === null || field === undefined) return;
		field.focus();
		// The field is an editor of its own: typed into, as a person would, it keeps its undo and its draft.
		document.execCommand("insertText", false, words);
	};
	return (
		<div className={styles.home} data-home={look.home} data-ascend-home="">
			<Scene scene={sceneOfLook(look)} />
			<div className={styles.homePage}>
				<div className={styles.hero}>
					<header>
						<h2>What should we build?</h2>
						<p>
							{greeting()}. {waiting.length === 0 ? "Nothing is waiting on you" : `${waiting.length} need you`}
							{working.length === 0 ? "" : `, ${working.length} working`}.
						</p>
					</header>
					{look.home === "drift" ? (
						<div className={styles.projects}>
							{[
								{ id: pi, name: "No project", count: rows.filter(({ project }) => project === pi).length },
								...projects
									.filter(({ id }) => id !== pi)
									.map(({ id, name, sessions: held }) => ({ id, name, count: held.length })),
							].map(({ id, name, count }) => (
								<button aria-pressed={id === place} key={id} onClick={() => setPlace(id)} type="button">
									<FolderIcon />
									<b>{name}</b>
									<small>{count} sessions</small>
								</button>
							))}
						</div>
					) : null}
					<div className={styles.composer} ref={composer}>
						{place === PI_WORKSPACE ? null : (
							<StartComposer key={place} onStarted={(session) => go(sessionSpot(session))} place={place} />
						)}
					</div>
					{look.home === "traverse" ? (
						<div className={styles.tasks}>
							{TASKS.map(([label, words]) => (
								<button key={label} onClick={() => start(words)} type="button">
									{label}
								</button>
							))}
						</div>
					) : null}
				</div>
				<div className={styles.activity}>
					{waiting.length === 0 ? null : (
						<section className={styles.card}>
							<h3>
								Needs you <span>{waiting.length}</span>
							</h3>
							{waiting.map((session) => (
								<Row key={session.id} session={session} shell={shell} />
							))}
						</section>
					)}
					<Activity rows={rows} shell={shell} working={working} />
				</div>
			</div>
		</div>
	);
}

function Activity({
	rows,
	working,
	shell,
}: {
	readonly rows: readonly Session[];
	readonly working: readonly Session[];
	readonly shell: Shell;
}) {
	const [span, setSpan] = useState<(typeof WINDOWS)[number][0]>("24h");
	const [all, setAll] = useState(false);
	const [now] = useState(() => Date.now());
	const inside = useMemo(() => {
		const since = now - (WINDOWS.find(([key]) => key === span)?.[1] ?? 0);
		return rows.filter(({ at }) => at >= since);
	}, [rows, span, now]);
	const tabs = {
		ready: ["Ready for review", inside.filter(({ state }) => state === "ready"), "Nothing unread in this window."],
		working: ["Working", working, "No agents are running."],
		recent: ["All recent", inside, "No sessions in this window."],
	} as const;
	const [picked, setPicked] = useState<keyof typeof tabs>();
	const tab = picked ?? (tabs.ready[1].length > 0 ? "ready" : "recent");
	const [, held, empty] = tabs[tab];
	return (
		<section aria-label="Sessions" className={styles.card}>
			<div className={styles.tabs}>
				{(Object.keys(tabs) as (keyof typeof tabs)[]).map((key) => (
					<button aria-pressed={key === tab} key={key} onClick={() => setPicked(key)} type="button">
						{tabs[key][0]} <span>{tabs[key][1].length}</span>
					</button>
				))}
				<span className={styles.gap} />
				<span className={styles.windows}>
					{WINDOWS.map(([key]) => (
						<button aria-pressed={key === span} key={key} onClick={() => setSpan(key)} type="button">
							{key}
						</button>
					))}
				</span>
			</div>
			{(all ? held : held.slice(0, SHORT)).map((session) => (
				<Row key={session.id} session={session} shell={shell} />
			))}
			{held.length === 0 ? <p className={styles.quiet}>{empty}</p> : null}
			{!all && held.length > SHORT ? (
				<button className={styles.more} onClick={() => setAll(true)} type="button">
					Show {held.length - SHORT} more
				</button>
			) : null}
		</section>
	);
}

function greeting(): string {
	const hour = new Date().getHours();
	return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}
