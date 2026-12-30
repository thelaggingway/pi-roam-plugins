// Ascend's lean sidebar: brand + top-left `+` Create menu, compact daily view strip, collapsible filters +
// unified session list (Pi + ACP), and a sleek status + resources + Settings foot (replacing the bottom status bar).

import { mayMake } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	AddIcon,
	ComputerIcon,
	FolderIcon,
	homePath,
	LayersIcon,
	PageConnection,
	PiMark,
	Popover,
	SettingsIcon,
	SmartToyIcon,
	useAction,
	usePopup,
	usePreHold,
	useRegistry,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { AcpSessionKind } from "../acp/contract.ts";
import { prepareSession } from "../shared/sessions/ahead.ts";
import { acpStatusToState } from "./acp-sessions.tsx";
import styles from "./ascend.module.css";
import { AscendApp } from "./contract.ts";
import { HostResourcesButton } from "./host-resources.tsx";
import { ALL_SETTINGS, acpSpot, HOME, sessionSpot } from "./route.ts";
import { SessionList } from "./session-list.tsx";
import type { Shell } from "./shell.tsx";

type Props = { readonly shell: Shell };

export function Sidebar({ shell, hidden }: Props & { readonly hidden?: boolean }) {
	return (
		<aside hidden={hidden} className={styles.side} data-side="ridge">
			<div className={styles.panel}>
				<Brand shell={shell} />
				<ViewList shell={shell} />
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
				<PiMark size={18} />
				<span>Ascend</span>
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

/** Compact primary navigation strip (Home, Feed, Swarm, Projects); all secondary views live in the Views directory. */
function ViewList({ shell }: Props) {
	const { views, spot, go } = shell;
	const waiting = useWaiting(shell);
	const hasFeed = views.some((v) => v.id === "feed");
	const badgeView = hasFeed ? "feed" : "home";
	const primaryViews = views.filter((view) => view.primary === true);
	return (
		<nav aria-label="Views" className={styles.navPills}>
			{primaryViews.map(({ id, label, description, icon: Icon }) => (
				<button
					aria-current={id === spot.view ? "page" : undefined}
					className={styles.navPill}
					data-ascend-view={id}
					key={id}
					onClick={() => go({ view: id, piece: [] })}
					title={description}
					type="button"
				>
					<span className={styles.viewIcon}>
						<Icon />
					</span>
					<span className={styles.navPillLabel}>{label}</span>
					{id === badgeView && waiting > 0 ? <b className={styles.badge}>{waiting}</b> : null}
				</button>
			))}
		</nav>
	);
}

/** Sleek sidebar footer: connection dot, Fleet VMs filter chip, working/waiting indicator, Host resources, Settings. */
function Foot({ shell }: Props) {
	const connection = useRegistry(PageConnection);
	const preHold = usePreHold();
	const { sessions, acpSessions, fleet, go, spot, views } = shell;
	const online = connection === undefined || connection === "connected";
	const working =
		sessions.rows.filter(({ state }) => state === "working").length +
		acpSessions.filter(({ status }) => status === "running").length;
	const waitingPi = sessions.rows.filter(({ state }) => state === "waiting" || state === "failed");
	const waitingAcp = acpSessions.filter(({ status }) => {
		const s = acpStatusToState(status);
		return s === "waiting" || s === "failed";
	});
	const waitingCount = waitingPi.length + waitingAcp.length;
	const hasFeed = views.some((v) => v.id === "feed");
	return (
		<div className={styles.foot} data-ascend-foot="">
			<span
				className={styles.footStatus}
				title={online ? "Connected to Pi Roam" : "Reconnecting…"}
				data-tone={online ? "live" : "wait"}
			>
				<i className={styles.dot} data-tone={online ? "live" : "wait"} />
				{working > 0 ? <span className={styles.footCount}>{working}</span> : null}
			</span>
			{waitingCount > 0 ? (
				<button
					className={styles.need}
					onPointerDown={(event) => {
						if (event.button === 0 && !hasFeed && waitingPi[0]) {
							prepareSession(preHold, waitingPi[0].id, waitingPi[0].row);
						}
					}}
					onClick={() => {
						if (hasFeed) go({ view: "feed", piece: [] });
						else if (waitingPi[0] !== undefined) go(sessionSpot(waitingPi[0].id));
						else if (waitingAcp[0] !== undefined) go(acpSpot(waitingAcp[0].id, waitingAcp[0].workspace));
					}}
					title={`${waitingCount} session${waitingCount === 1 ? "" : "s"} waiting for you`}
					type="button"
				>
					{waitingCount} waiting
				</button>
			) : null}
			{fleet.total > 0 || fleet.controllerId !== undefined ? <FleetFooterChip shell={shell} /> : null}
			<span className={styles.gap} />
			<HostResourcesButton />
			<button
				aria-current={spot.view === "settings" ? "page" : undefined}
				aria-label="Settings"
				className={styles.footIcon}
				onClick={() => go(ALL_SETTINGS)}
				title="Settings"
				type="button"
			>
				<SettingsIcon />
			</button>
		</div>
	);
}

/** Interactive Fleet popover in the sidebar footer: inspect VMs, wake paused boxes, filter sidebar, or open Fleet. */
function FleetFooterChip({ shell: { fleet, filter, setFilter, go, views } }: Props) {
	const popup = usePopup();
	const wakeAction = useAction();
	const vmActiveCount = Math.max(fleet.ready, fleet.running);
	const hasFleetView = views.some((v) => v.id === "fleet");
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				aria-label={`InstaBox Fleet (${fleet.total} VMs)`}
				className={styles.fleetChip}
				data-active={filter.vmOnly === true ? "" : undefined}
				data-ascend-fleet=""
				title={
					fleet.total === 0
						? "InstaBox Fleet ready (no VMs attached yet)"
						: `InstaBox Fleet: ${vmActiveCount}/${fleet.total} live`
				}
			>
				<ComputerIcon />
				<span>{fleet.total}</span>
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" side="top" sideOffset={8}>
					<Popover.Popup aria-label="InstaBox Fleet" className={styles.fleetPopover} data-ascend-fleet-popover="">
						<div className={styles.fleetPopHead}>
							<strong>InstaBox Fleet</strong>
							<span>
								{vmActiveCount}/{fleet.total} live
							</span>
						</div>
						{fleet.boxes.length === 0 ? (
							<p className={styles.fleetPopEmpty}>No VMs attached yet. Launch one from Home → InstaBox VM.</p>
						) : (
							<div className={styles.fleetPopList}>
								{fleet.boxes.map((box) => {
									const live = box.cloudState === "running" || box.status === "ready";
									const paused = box.cloudState === "suspended" || box.cloudState === "stopped";
									return (
										<div className={styles.fleetPopRow} key={box.id}>
											<i className={styles.envDot} data-state={live ? "live" : "paused"} />
											<span className={styles.fleetPopName} title={box.name}>
												{box.name}
											</span>
											{paused && box.wake !== undefined ? (
												<button
													className={styles.fleetPopAction}
													disabled={wakeAction.pending}
													onClick={() => void wakeAction.run((ctx) => box.wake!(ctx))}
													type="button"
												>
													Wake
												</button>
											) : (
												<span className={styles.fleetPopState}>{live ? "Live" : box.cloudState}</span>
											)}
										</div>
									);
								})}
							</div>
						)}
						<div className={styles.fleetPopFoot}>
							<button
								aria-pressed={filter.vmOnly === true}
								onClick={() => {
									setFilter({ ...filter, vmOnly: filter.vmOnly !== true });
									popup.onOpenChange(false);
								}}
								type="button"
							>
								{filter.vmOnly ? "Show all threads" : "Filter VM threads"}
							</button>
							{hasFleetView ? (
								<button
									onClick={() => {
										popup.onOpenChange(false);
										go({ view: "fleet", piece: [] });
									}}
									type="button"
								>
									Manage Fleet
								</button>
							) : null}
						</div>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
