// Ascend's single streamlined sidebar (Ridge): brand + top-left `+` Create menu (Session, ACP Session, Project, Group),
// primary daily views (Home + Feed with waiting badge), unified session list (Pi + ACP), and Settings foot.

import { mayMake } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	AddIcon,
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
import { AcpSessionKind } from "../acp/contract.ts";
import { acpStatusToState } from "./acp-sessions.tsx";
import styles from "./ascend.module.css";
import { ALL_SETTINGS } from "./route.ts";
import { SessionList } from "./session-list.tsx";
import type { Shell } from "./shell.tsx";

type Props = { readonly shell: Shell };

export function Sidebar({ shell }: Props) {
	return (
		<aside className={styles.side} data-side="ridge">
			<div className={styles.panel}>
				<Brand shell={shell} />
				<ViewList shell={shell} />
				<hr />
				<SessionList shell={shell} />
				<Foot shell={shell} />
			</div>
		</aside>
	);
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

/** Only primary daily views (Home + Feed); secondary & optional views live strictly in the searchable Views switcher. */
function ViewList({ shell }: Props) {
	const { views, spot, go } = shell;
	const waiting = useWaiting(shell);
	const hasFeed = views.some((v) => v.id === "feed");
	const badgeView = hasFeed ? "feed" : "home";
	const shown = views.filter((view) => view.primary === true || view.id === spot.view);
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
					{id === badgeView && waiting > 0 ? <b className={styles.badge}>{waiting}</b> : null}
				</button>
			))}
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
