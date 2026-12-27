// Ascend's single streamlined sidebar (Ridge): brand + top-left `+` Create menu (Session, ACP Session, Project, Group),
// primary daily views (Home + Feed with waiting badge), unified session list (Pi + ACP), and Settings foot.

import { mayMake } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	AddIcon,
	ChevronRightIcon,
	ExpandMoreIcon,
	FolderIcon,
	homePath,
	LayersIcon,
	PiMark,
	Popover,
	SettingsIcon,
	SmartToyIcon,
	usePopup,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { AcpSessionKind } from "../acp/contract.ts";
import { acpStatusToState } from "./acp-sessions.tsx";
import styles from "./ascend.module.css";
import { AscendApp } from "./contract.ts";
import { ALL_SETTINGS, HOME } from "./route.ts";
import { SessionList } from "./session-list.tsx";
import type { Shell } from "./shell.tsx";

type Props = { readonly shell: Shell };

export function Sidebar({ shell, hidden }: Props & { readonly hidden?: boolean }) {
	return (
		<aside hidden={hidden} className={styles.side} data-side="ridge">
			<div className={styles.panel}>
				<Brand shell={shell} />
				<ViewList shell={shell} />
				<hr />
				<GroupedList shell={shell} />
				<Foot shell={shell} />
			</div>
		</aside>
	);
}

function GroupedList({ shell }: Props) {
	const providers = shell.views.flatMap((v) => (v.groupedThreads ? [v.groupedThreads] : []));
	const base = shell.triage.smartEngineId ? [shell.triage.smartEngineId] : [];
	const render = (n: number, ids: ReadonlySet<string>): React.ReactNode => {
		const Provider = providers[n];
		if (Provider) return <Provider>{(rows) => render(n + 1, new Set([...ids, ...rows]))}</Provider>;
		return <SessionList shell={shell} grouped={ids} />;
	};
	return render(0, new Set(base));
}
const MAKES = ["makes"] as const;

function Brand({ shell }: Props) {
	return (
		<div className={styles.brandRow}>
			<a
				className={styles.brand}
				href={homePath([], AscendApp)}
				onClick={(event) => {
					if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
					event.preventDefault();
					shell.go(HOME);
				}}
			>
				<PiMark size={20} />
				<strong>Pi</strong> Ascend
			</a>
			<CreateMenu shell={shell} side="bottom" triggerClass={styles.createTrigger} />
		</div>
	);
}

/** Prominent `+` menu at the top-left of the sidebar for creating a session, ACP session, project, or group upfront. */
function CreateMenu({
	shell: { pi, go, ask },
	side,
	triggerClass,
}: Props & { readonly side: "bottom" | "right"; readonly triggerClass: string }) {
	const popup = usePopup();
	const top = useWorkspace(pi, MAKES);
	const canProject = top.kind === "ready" && mayMake(top.held.data.makes, Project);
	const canAcp = top.kind === "ready" && mayMake(top.held.data.makes, AcpSessionKind);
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
				title="New session, ACP session, project, or group"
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
						{canAcp ? (
							<button onClick={() => pick(() => ask({ kind: "acp" }))} type="button">
								<SmartToyIcon />
								New ACP session
							</button>
						) : null}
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

/** How many sessions (Pi + ACP) wait on the reader: Feed's triage badge (or Home's if Feed is off). */
function useWaiting({ sessions, acpSessions }: Shell): number {
	const piWaiting = sessions.rows.filter(({ state }) => state === "waiting" || state === "failed").length;
	const acpWaiting = acpSessions.filter(({ status }) => {
		const s = acpStatusToState(status);
		return s === "waiting" || s === "failed";
	}).length;
	return piWaiting + acpWaiting;
}

/** Primary daily views (Home, Feed, Swarm) plus a collapsible "More views" dropdown for additional enabled views. */
function ViewList({ shell }: Props) {
	const { views, spot, go } = shell;
	const [moreOpen, setMoreOpen] = useState(false);
	const waiting = useWaiting(shell);
	const hasFeed = views.some((v) => v.id === "feed");
	const badgeView = hasFeed ? "feed" : "home";
	const primaryViews = views.filter((view) => view.primary === true);
	const extraViews = views.filter((view) => view.primary !== true);
	const activeExtra = extraViews.find((view) => view.id === spot.view);
	const renderView = ({ id, label, description, icon: Icon, hue }: (typeof views)[number]) => (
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
			{id === badgeView && waiting > 0 ? <b className={styles.badge}>{waiting}</b> : null}
		</button>
	);
	return (
		<nav aria-label="Views" className={styles.views}>
			{primaryViews.map(renderView)}
			{extraViews.length > 0 ? (
				<>
					<button
						aria-expanded={moreOpen}
						className={styles.moreViewsToggle}
						data-ascend-more-views=""
						onClick={() => setMoreOpen((open) => !open)}
						type="button"
					>
						<span className={styles.viewIcon}>{moreOpen ? <ExpandMoreIcon /> : <ChevronRightIcon />}</span>
						<span className={styles.grow}>More views</span>
						<span className={styles.moreViewsCount}>{extraViews.length}</span>
					</button>
					{moreOpen ? (
						<div className={styles.extraViews} data-ascend-extra-views="">
							{extraViews.map(renderView)}
						</div>
					) : activeExtra !== undefined ? (
						<div className={styles.extraViews}>{renderView(activeExtra)}</div>
					) : null}
				</>
			) : null}
		</nav>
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
