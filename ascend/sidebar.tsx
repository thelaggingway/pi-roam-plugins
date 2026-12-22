// The sidebar in its five designs. Each has the same parts, laid out its own way: New session, every view, the sessions
// with a search and a state filter, and the foot. Vista is only its icons; its sessions open beside them.

import { mayMake } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	AddIcon,
	ChevronRightIcon,
	FolderIcon,
	ForumIcon,
	homePath,
	LayersIcon,
	PiMark,
	Popover,
	SettingsIcon,
	usePopup,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Session } from "../shared/sessions/sessions.ts";
import styles from "./ascend.module.css";
import type { Design } from "./look.ts";
import { ALL_SETTINGS } from "./route.ts";
import { Row, SessionList, WithMenu } from "./session-list.tsx";
import type { Shell } from "./shell.tsx";
import { isAway } from "./tree.ts";

type Props = { readonly shell: Shell };

export function Sidebar({ shell, design }: Props & { readonly design: Design }) {
	switch (design) {
		case "vista":
			return (
				<aside className={styles.side} data-side="vista">
					<Rail sessions shell={shell} />
				</aside>
			);
		case "traverse":
			return (
				<aside className={styles.side} data-side="traverse">
					<Rail accent shell={shell} />
					<div className={styles.panel}>
						<Brand shell={shell} />
						<SessionList shell={shell} />
					</div>
				</aside>
			);
		case "drift":
			return (
				<aside className={styles.side} data-side="drift">
					<div className={styles.panel}>
						<Brand shell={shell} />
						<NewButton shell={shell} />
						<Strip shell={shell} />
						<SessionList shell={shell} timeline />
						<Foot shell={shell} />
					</div>
				</aside>
			);
		case "horizon":
			return (
				<aside className={styles.side} data-side="horizon">
					<div className={styles.panel}>
						<ProjectPanel shell={shell} />
					</div>
				</aside>
			);
		case "ridge":
			return (
				<aside className={styles.side} data-side="ridge">
					<div className={styles.panel}>
						<Brand shell={shell} />
						<NewButton shell={shell} />
						<ViewList shell={shell} />
						<hr />
						<SessionList shell={shell} />
						<Foot shell={shell} />
					</div>
				</aside>
			);
	}
}

const MAKES = ["makes"] as const;

function Brand({ shell }: Props) {
	return (
		<div className={styles.brandRow}>
			<a className={styles.brand} href={homePath([])}>
				<PiMark size={20} />
				<strong>Pi</strong> Ascend
			</a>
			<CreateMenu shell={shell} side="bottom" triggerClass={styles.createTrigger} />
		</div>
	);
}

/** Prominent `+` menu at the top-left of the sidebar for creating a session, project, or group upfront. */
function CreateMenu({
	shell: { pi, go, ask },
	side,
	triggerClass,
}: Props & { readonly side: "bottom" | "right"; readonly triggerClass: string }) {
	const popup = usePopup();
	const top = useWorkspace(pi, MAKES);
	const canProject = top.kind === "ready" && mayMake(top.held.data.makes, Project);
	const pick = (run: () => void) => {
		popup.onOpenChange(false);
		run();
	};
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				aria-label="New session, project, or group"
				className={triggerClass}
				data-ascend-create=""
				title="New session, project, or group"
			>
				<AddIcon />
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" side={side} sideOffset={6}>
					<Popover.Popup aria-label="Create" className={styles.createMenu} data-ascend-create-menu="">
						<button onClick={() => pick(() => go({ view: "new", piece: [] }))} type="button">
							<AddIcon />
							New session
						</button>
						{canProject ? (
							<button onClick={() => pick(() => ask({ kind: "project" }))} type="button">
								<FolderIcon />
								New project
							</button>
						) : null}
						<button onClick={() => pick(() => ask({ kind: "group" }))} type="button">
							<LayersIcon />
							New group
						</button>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function NewButton({ shell: { go } }: Props) {
	return (
		<button className={styles.primary} onClick={() => go({ view: "new", piece: [] })} type="button">
			<AddIcon />
			New session
		</button>
	);
}

/** How many sessions wait on the reader: Home's badge. */
function useWaiting({ sessions }: Shell): number {
	return sessions.rows.filter(({ state }) => state === "waiting" || state === "failed").length;
}

/** Ridge: the views by name; those not primary behind "more" unless opened or shown. */
function ViewList({ shell }: Props) {
	const { views, spot, look, setLook, go } = shell;
	const waiting = useWaiting(shell);
	const shown = views.filter((view) => look.everyView === true || view.primary === true || view.id === spot.view);
	return (
		<nav aria-label="Views" className={styles.views}>
			{shown.map(({ id, label, description, icon: Icon, hue }) => (
				<button
					aria-current={id === spot.view ? "page" : undefined}
					className={styles.view}
					data-ascend-view={id}
					key={id}
					onClick={() => go({ view: id, piece: [] })}
					title={description}
					type="button"
				>
					<span className={styles.viewIcon} style={{ color: id === spot.view ? undefined : hue }}>
						<Icon />
					</span>
					<span className={styles.grow}>{label}</span>
					{id === "home" && waiting > 0 ? <b className={styles.badge}>{waiting}</b> : null}
				</button>
			))}
			<button
				aria-expanded={look.everyView === true}
				className={styles.more}
				onClick={() => setLook({ everyView: look.everyView !== true })}
				type="button"
			>
				<ChevronRightIcon />
				{look.everyView === true ? "Fewer views" : `${views.length - shown.length} more views`}
			</button>
		</nav>
	);
}

/** Drift and Horizon: every view's icon in one row. */
function Strip({ shell, plain = false }: Props & { readonly plain?: boolean }) {
	const { views, spot, go } = shell;
	const waiting = useWaiting(shell);
	return (
		<nav aria-label="Views" className={styles.strip}>
			{views.map(({ id, label, icon: Icon, hue }) => (
				<button
					aria-current={id === spot.view ? "page" : undefined}
					aria-label={label}
					className={styles.icon}
					data-ascend-view={id}
					key={id}
					onClick={() => go({ view: id, piece: [] })}
					style={{ color: plain || id === spot.view ? undefined : hue }}
					title={label}
					type="button"
				>
					<Icon />
					{id === "home" && waiting > 0 ? <i className={styles.signal} /> : null}
				</button>
			))}
		</nav>
	);
}

/** Vista and Traverse: the views as a rail of icons; with `sessions`, the list opens beside it. */
function Rail({
	shell,
	accent = false,
	sessions = false,
}: Props & { readonly accent?: boolean; readonly sessions?: boolean }) {
	const { go, spot } = shell;
	const popup = usePopup();
	return (
		<div className={styles.rail} data-accent={accent ? "" : undefined}>
			<CreateMenu shell={shell} side="right" triggerClass={styles.railNew} />
			{sessions ? (
				<Popover.Root popup={popup}>
					<Popover.Trigger aria-label="Sessions" className={styles.icon} title="Sessions">
						<ForumIcon />
					</Popover.Trigger>
					<Popover.Portal>
						<Popover.Positioner align="start" side="right" sideOffset={8}>
							<Popover.Popup aria-label="Sessions" className={styles.flyout}>
								<SessionList
									shell={{
										...shell,
										go: (next) => {
											popup.onOpenChange(false);
											go(next);
										},
									}}
								/>
							</Popover.Popup>
						</Popover.Positioner>
					</Popover.Portal>
				</Popover.Root>
			) : null}
			<Strip plain={accent} shell={shell} />
			<span className={styles.grow} />
			<button
				aria-current={spot.view === "settings" ? "page" : undefined}
				aria-label="Settings"
				className={styles.icon}
				onClick={() => go(ALL_SETTINGS)}
				title="Settings"
				type="button"
			>
				<SettingsIcon />
			</button>
		</div>
	);
}

function Foot({ shell: { go, spot } }: Props) {
	return (
		<div className={styles.foot}>
			<button
				aria-current={spot.view === "settings" ? "page" : undefined}
				className={styles.view}
				onClick={() => go(ALL_SETTINGS)}
				type="button"
			>
				<span className={styles.viewIcon}>
					<SettingsIcon />
				</span>
				Settings
			</button>
		</div>
	);
}

/** Horizon: one project at a time, its sessions in short sections. */
function ProjectPanel({ shell }: Props) {
	const { sessions, triage } = shell;
	const [picked, setPicked] = useState("");
	const rows = sessions.rows.filter(
		(session) =>
			(picked === "" || session.project === picked) && !isAway(session, triage.of.get(session.id), Date.now()),
	);
	const sections = [
		["Needs you", rows.filter(({ state }) => state === "waiting" || state === "failed")],
		["Working", rows.filter(({ state }) => state === "working")],
		["Recent", rows.filter(({ state }) => state === "ready" || state === "quiet")],
	] as const;
	return (
		<>
			<Brand shell={shell} />
			<select
				aria-label="Project"
				className={styles.switcher}
				onChange={(event) => setPicked(event.currentTarget.value)}
				value={picked}
			>
				<option value="">All projects</option>
				{sessions.projects.map(({ id, name }) => (
					<option key={id} value={id}>
						{name}
					</option>
				))}
			</select>
			<NewButton shell={shell} />
			<Strip shell={shell} />
			<WithMenu shell={shell}>
				<div className={styles.rows}>
					{sections.map(([title, held]) =>
						held.length === 0 ? null : <Section key={title} rows={held} shell={shell} title={title} />,
					)}
					{rows.length === 0 ? <p className={styles.quiet}>No sessions here yet.</p> : null}
				</div>
			</WithMenu>
			<Foot shell={shell} />
		</>
	);
}

/** Rows of a section before "Show more". */
const SHORT = 6;

function Section({ title, rows, shell }: Props & { readonly title: string; readonly rows: readonly Session[] }) {
	const [all, setAll] = useState(false);
	return (
		<>
			<h2 className={styles.section}>
				{title} <span>{rows.length}</span>
			</h2>
			{(all ? rows : rows.slice(0, SHORT)).map((session) => (
				<Row key={session.id} session={session} shell={shell} />
			))}
			{!all && rows.length > SHORT ? (
				<button className={styles.more} onClick={() => setAll(true)} type="button">
					Show {rows.length - SHORT} more
				</button>
			) : null}
		</>
	);
}
