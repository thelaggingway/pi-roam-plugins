// What a person does to a session, in one menu: right click on its row, or ⋯ by its name. Pi's own acts stand only
// where the reader may do them; the rest is theirs alone (`MyTriage`).

import { BACKGROUND_CONTEXT, type SessionId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	ArchiveIcon,
	AutoAwesomeIcon,
	CallSplitIcon,
	CheckIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	ComputerIcon,
	DeleteIcon,
	EditIcon,
	FolderIcon,
	HistoryIcon,
	homePath,
	KeepIcon,
	KeepOffIcon,
	LinkIcon,
	Menu,
	MoreHorizIcon,
	MoveUpIcon,
	OpenInNewIcon,
	PersonAddIcon,
	SettingsIcon,
	SubdirectoryArrowRightIcon,
	TaskAltIcon,
	UndoIcon,
	useLinks,
	usePopup,
	useRegistry,
	useWorkspace,
	ViewAgendaIcon,
	VisibilityOffIcon,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, type RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { usePlaceActs } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComponentType, memo, type ReactNode, useState } from "react";
import { useArchive } from "../shared/sessions/archive.ts";
import type { Session } from "../shared/sessions/sessions.ts";
import { type AcpSessionItem, acpStatusToState, isAcpAway } from "./acp-sessions.tsx";
import styles from "./ascend.module.css";
import { AscendApp } from "./contract.ts";
import { acpSpot, ascendRoute, HOME, sessionSpot, shownSession } from "./route.ts";
import type { Shell } from "./shell.tsx";
import { isAway } from "./tree.ts";

const NO_READ = [] as const;

const HOUR = 3_600_000;
const SNOOZES = [
	["1 hour", HOUR],
	["3 hours", 3 * HOUR],
	["1 day", 24 * HOUR],
] as const;
/** The sessions offered to nest under: the newest active (non-settled) top-level sessions. */
const PARENTS = 25;

/** `session`'s items, in a menu that is open; `close` for an act that opens something itself. */
export function SessionItems({ shell, session }: { readonly shell: Shell; readonly session: Session }) {
	const { triage, sessions, go, spot, ask } = shell;
	const [page, setPage] = useState<"main" | "group" | "labels" | "snooze" | "nest">("main");
	const acts = usePlaceActs(session.id);
	const links = useLinks();
	const railActions = useRegistry(CodingRailActions) ?? [];
	const railRow: RailRow = {
		kind: "workspace",
		workspace: session.id,
		workspaceKind: SessionWorkspace.name,
		name: session.name,
		parent: session.project,
	} as unknown as RailRow;
	const extraActions = railActions.filter((action) => action.appliesTo === undefined || action.appliesTo(railRow));
	const { archive } = useArchive(session);
	const { id } = session;
	const kept = triage.of.get(id);
	const currentLabels = triage.labelsOf.get(id) ?? [];
	const away = isAway(session, kept, Date.now());
	const address = homePath(ascendRoute.format(sessionSpot(id)), AscendApp);
	const nested = (kept?.parent ?? "") !== "";
	const holds = [...triage.of.values()].some(({ parent }) => parent === id);
	const hasTab = triage.tabs.includes(id);
	const back = (
		<Item icon={ChevronLeftIcon} onPress={() => setPage("main")} stays>
			Back
		</Item>
	);
	if (page === "snooze")
		return (
			<>
				{back}
				<Menu.Separator />
				<SnoozeItems id={id} set={triage.set} />
			</>
		);
	if (page === "group")
		return (
			<>
				{back}
				<Menu.Separator />
				{triage.groups.map((group) => (
					<Item
						checked={kept?.group === group.id}
						icon={Dot(group.color)}
						key={group.id}
						onPress={() => triage.set({ session: id, group: kept?.group === group.id ? "" : group.id })}
					>
						{group.name}
					</Item>
				))}
				<Item icon={AddIcon} onPress={() => ask({ kind: "group", session: id })}>
					New group…
				</Item>
			</>
		);
	if (page === "labels")
		return (
			<>
				{back}
				<Menu.Separator />
				{triage.allLabels.map((label) => {
					const has = currentLabels.includes(label);
					return (
						<Item
							checked={has}
							icon={FolderIcon}
							key={label}
							onPress={() =>
								triage.setLabels(
									id,
									has ? currentLabels.filter((one) => one !== label) : [...currentLabels, label],
								)
							}
							stays
						>
							#{label}
						</Item>
					);
				})}
				<Item icon={AddIcon} onPress={() => ask({ kind: "labels", session: id })}>
					Add / edit labels…
				</Item>
			</>
		);
	if (page === "nest")
		return (
			<>
				{back}
				<Menu.Separator />
				{sessions.rows
					.filter(
						(one) =>
							one.id !== id &&
							(triage.of.get(one.id)?.parent ?? "") === "" &&
							!isAway(one, triage.of.get(one.id), Date.now()),
					)
					.slice(0, PARENTS)
					.map((one) => (
						<Item
							icon={SubdirectoryArrowRightIcon}
							key={one.id}
							onPress={() => triage.set({ session: id, parent: one.id })}
						>
							{one.name}
						</Item>
					))}
			</>
		);
	return (
		<>
			<Item icon={ViewAgendaIcon} onPress={() => triage.set({ session: id, tab: !hasTab })}>
				{hasTab ? "Close its tab" : "Open in tab"}
			</Item>
			<Item icon={OpenInNewIcon} onPress={() => void window.open(address, "_blank", "noopener")}>
				Open in new browser tab
			</Item>
			<Item
				icon={LinkIcon}
				onPress={() => void navigator.clipboard.writeText(new URL(address, location.origin).href)}
			>
				Copy link
			</Item>
			<Item icon={PersonAddIcon} onPress={() => ask({ kind: "share", session: id })}>
				Share…
			</Item>
			<Menu.Separator />
			<Item
				icon={kept?.pinned === true ? KeepOffIcon : KeepIcon}
				onPress={() => triage.set({ session: id, pinned: kept?.pinned !== true })}
			>
				{kept?.pinned === true ? "Unpin" : "Pin"}
			</Item>
			{session.state === "quiet" ? (
				<Item icon={VisibilityOffIcon} onPress={() => triage.set({ session: id, unread: true })}>
					Mark unread
				</Item>
			) : null}
			{away ? (
				<Item icon={TaskAltIcon} onPress={() => triage.set({ session: id, settled: false, snoozedUntil: 0 })}>
					{(kept?.snoozedUntil ?? 0) > Date.now() ? "Wake now" : "Unsettle"}
				</Item>
			) : (
				<>
					{session.state !== "working" ? (
						<Item icon={TaskAltIcon} onPress={() => triage.set({ session: id, settled: true })}>
							Settle
						</Item>
					) : null}
					<Item icon={HistoryIcon} more onPress={() => setPage("snooze")} stays>
						Snooze
					</Item>
				</>
			)}
			<Menu.Separator />
			{acts?.moveTo === true ? (
				<Item icon={MoveUpIcon} onPress={() => ask({ kind: "move-project", session: id })}>
					Move to project…
				</Item>
			) : null}
			<Item
				icon={FolderIcon}
				more
				onPress={() => (triage.groups.length === 0 ? ask({ kind: "group", session: id }) : setPage("group"))}
				stays={triage.groups.length > 0}
			>
				Move to group
			</Item>
			{(kept?.group ?? "") === "" ? null : (
				<Item icon={FolderIcon} onPress={() => triage.set({ session: id, group: "" })}>
					Ungroup
				</Item>
			)}
			<Item
				icon={AddIcon}
				more
				onPress={() => (triage.allLabels.length === 0 ? ask({ kind: "labels", session: id }) : setPage("labels"))}
				stays={triage.allLabels.length > 0}
			>
				Labels{currentLabels.length > 0 ? ` (${currentLabels.length})` : ""}
			</Item>
			{nested ? (
				<Item icon={SubdirectoryArrowRightIcon} onPress={() => triage.set({ session: id, parent: "" })}>
					Unnest
				</Item>
			) : (
				<>
					<Item icon={AddIcon} onPress={() => go({ view: "new", piece: [id] })}>
						New nested session
					</Item>
					{holds || sessions.rows.length < 2 ? null : (
						<Item icon={SubdirectoryArrowRightIcon} more onPress={() => setPage("nest")} stays>
							Nest under
						</Item>
					)}
				</>
			)}
			<Menu.Separator />
			{acts?.rename === true ? (
				<Item icon={EditIcon} onPress={() => ask({ kind: "rename", session: id })}>
					Rename…
				</Item>
			) : null}
			{extraActions.map((action) => {
				const rawTitle = action.title as unknown as { readonly fallback?: unknown };
				const label =
					typeof action.title === "string"
						? action.title
						: typeof rawTitle?.fallback === "string"
							? rawTitle.fallback
							: (action.id.split(".").at(-1) ?? "Action");
				return (
					<Item
						icon={action.icon ?? AutoAwesomeIcon}
						key={action.id}
						onPress={() => void action.run(railRow, BACKGROUND_CONTEXT, links).catch(() => {})}
					>
						{label}
					</Item>
				);
			})}
			<Item icon={ComputerIcon} onPress={() => ask({ kind: "move", session: id })}>
				Machine and folder…
			</Item>
			<Item icon={CallSplitIcon} onPress={() => ask({ kind: "handoff", session: id })}>
				Continue with…
			</Item>
			<Item icon={OpenInNewIcon} onPress={() => ask({ kind: "export", session: id })}>
				Export…
			</Item>
			<Item icon={SettingsIcon} onPress={() => go({ view: "settings", piece: ["workspace", id] })}>
				Session settings…
			</Item>
			{archive === undefined ? null : (
				<Item
					icon={ArchiveIcon}
					onPress={async () => {
						if ((await archive()) && shownSession(spot) === id) go(HOME);
					}}
				>
					Archive
				</Item>
			)}
			{acts?.move === true ? (
				<Item danger icon={DeleteIcon} onPress={() => ask({ kind: "delete", session: id })}>
					Delete…
				</Item>
			) : null}
		</>
	);
}

function Item({
	icon: Icon,
	children,
	onPress,
	checked,
	more,
	stays,
	danger,
}: {
	readonly icon: ComponentType;
	readonly children: ReactNode;
	readonly onPress: () => unknown;
	readonly checked?: boolean;
	/** Leads to more items. */
	readonly more?: boolean;
	/** Keeps the menu open. */
	readonly stays?: boolean;
	readonly danger?: boolean;
}) {
	return (
		<Menu.Item
			closeOnClick={stays !== true}
			data-danger={danger === true ? "" : undefined}
			onClick={() => void onPress()}
		>
			<span className={styles.menuItem} data-danger={danger === true ? "" : undefined}>
				<Icon />
				<span>{children}</span>
				{checked === true ? <CheckIcon /> : more === true ? <ChevronRightIcon /> : null}
			</span>
		</Menu.Item>
	);
}

/** A group's colour as an icon. */
function Dot(color: string): ComponentType {
	return () => <i className={styles.groupDot} data-color={color} />;
}

/** ⋯ by the shown session's name. */
export function SessionMenu({ shell, session }: { readonly shell: Shell; readonly session: Session }) {
	const popup = usePopup();
	return (
		<Menu.Root popup={popup}>
			<Menu.Trigger
				render={
					<button aria-label="Session" className={styles.icon} data-ascend-session-menu="" type="button">
						<MoreHorizIcon />
					</button>
				}
			/>
			<Menu.Portal>
				<Menu.Positioner align="start" sideOffset={6}>
					<Menu.Popup data-ascend-menu={session.id}>
						<SessionItems session={session} shell={shell} />
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

/** Right-click and ⋯ menu items for an ACP session (`acp.session`). */
export function AcpSessionItems({ shell, item }: { readonly shell: Shell; readonly item: AcpSessionItem }) {
	const { triage, go, ask } = shell;
	const [page, setPage] = useState<"main" | "group" | "labels" | "snooze">("main");
	const parentWs = useWorkspace(item.workspace, NO_READ);
	const canRename = parentWs.kind === "ready" && parentWs.held.can.rename !== undefined;
	const canMove = parentWs.kind === "ready" && parentWs.held.can.move !== undefined;
	const id = item.id as unknown as SessionId;
	const kept = triage.of.get(id);
	const currentLabels = triage.labelsOf.get(id) ?? [];
	const state = acpStatusToState(item.status);
	const away = isAcpAway(item, kept, Date.now());
	const address = homePath(ascendRoute.format(acpSpot(item.id, item.workspace)), AscendApp);
	const hasTab = triage.tabs.includes(id);
	const back = (
		<Item icon={ChevronLeftIcon} onPress={() => setPage("main")} stays>
			Back
		</Item>
	);
	if (page === "snooze")
		return (
			<>
				{back}
				<Menu.Separator />
				<SnoozeItems id={id} set={triage.set} />
			</>
		);
	if (page === "group")
		return (
			<>
				{back}
				<Menu.Separator />
				{triage.groups.map((group) => (
					<Item
						checked={kept?.group === group.id}
						icon={Dot(group.color)}
						key={group.id}
						onPress={() => triage.set({ session: id, group: kept?.group === group.id ? "" : group.id })}
					>
						{group.name}
					</Item>
				))}
				<Item icon={AddIcon} onPress={() => ask({ kind: "group", session: id })}>
					New group…
				</Item>
			</>
		);
	if (page === "labels")
		return (
			<>
				{back}
				<Menu.Separator />
				{triage.allLabels.map((label) => {
					const has = currentLabels.includes(label);
					return (
						<Item
							checked={has}
							icon={FolderIcon}
							key={label}
							onPress={() =>
								triage.setLabels(
									id,
									has ? currentLabels.filter((one) => one !== label) : [...currentLabels, label],
								)
							}
							stays
						>
							#{label}
						</Item>
					);
				})}
				<Item icon={AddIcon} onPress={() => ask({ kind: "acp-labels", acp: item.id })}>
					Add / edit labels…
				</Item>
			</>
		);
	return (
		<>
			<Item icon={ViewAgendaIcon} onPress={() => triage.set({ session: id, tab: !hasTab })}>
				{hasTab ? "Close its tab" : "Open in tab"}
			</Item>
			<Item icon={OpenInNewIcon} onPress={() => void window.open(address, "_blank", "noopener")}>
				Open in new browser tab
			</Item>
			<Item
				icon={LinkIcon}
				onPress={() => void navigator.clipboard.writeText(new URL(address, location.origin).href)}
			>
				Copy link
			</Item>
			<Item icon={PersonAddIcon} onPress={() => ask({ kind: "acp-share", acp: item.id })}>
				Share…
			</Item>
			<Menu.Separator />
			<Item
				icon={kept?.pinned === true ? KeepOffIcon : KeepIcon}
				onPress={() => triage.set({ session: id, pinned: kept?.pinned !== true })}
			>
				{kept?.pinned === true ? "Unpin" : "Pin"}
			</Item>
			{state === "quiet" ? (
				<Item icon={VisibilityOffIcon} onPress={() => triage.set({ session: id, unread: true })}>
					Mark unread
				</Item>
			) : null}
			{away ? (
				<Item icon={TaskAltIcon} onPress={() => triage.set({ session: id, settled: false, snoozedUntil: 0 })}>
					{(kept?.snoozedUntil ?? 0) > Date.now() ? "Wake now" : "Unsettle"}
				</Item>
			) : (
				<>
					{state !== "working" ? (
						<Item icon={TaskAltIcon} onPress={() => triage.set({ session: id, settled: true })}>
							Settle
						</Item>
					) : null}
					<Item icon={HistoryIcon} more onPress={() => setPage("snooze")} stays>
						Snooze
					</Item>
				</>
			)}
			<Menu.Separator />
			{canMove ? (
				<Item icon={MoveUpIcon} onPress={() => ask({ kind: "acp-move-project", acp: item.id })}>
					Move to project…
				</Item>
			) : null}
			<Item
				icon={FolderIcon}
				more
				onPress={() => (triage.groups.length === 0 ? ask({ kind: "group", session: id }) : setPage("group"))}
				stays={triage.groups.length > 0}
			>
				Move to group
			</Item>
			{(kept?.group ?? "") === "" ? null : (
				<Item icon={FolderIcon} onPress={() => triage.set({ session: id, group: "" })}>
					Ungroup
				</Item>
			)}
			<Item
				icon={AddIcon}
				more
				onPress={() =>
					triage.allLabels.length === 0 ? ask({ kind: "acp-labels", acp: item.id }) : setPage("labels")
				}
				stays={triage.allLabels.length > 0}
			>
				Labels{currentLabels.length > 0 ? ` (${currentLabels.length})` : ""}
			</Item>
			<Menu.Separator />
			{canRename ? (
				<Item icon={EditIcon} onPress={() => ask({ kind: "acp-rename", acp: item.id })}>
					Rename…
				</Item>
			) : null}
			<Item icon={OpenInNewIcon} onPress={() => ask({ kind: "acp-export", acp: item.id })}>
				Export…
			</Item>
			<Item icon={SettingsIcon} onPress={() => go({ view: "settings", piece: ["thing", item.workspace, item.id] })}>
				Session settings…
			</Item>
			{canMove ? (
				<Item danger icon={DeleteIcon} onPress={() => ask({ kind: "acp-delete", acp: item.id })}>
					Delete…
				</Item>
			) : null}
		</>
	);
}

/** ⋯ by the shown ACP session's name. */
export function AcpSessionMenu({ shell, item }: { readonly shell: Shell; readonly item: AcpSessionItem }) {
	const popup = usePopup();
	return (
		<Menu.Root popup={popup}>
			<Menu.Trigger
				render={
					<button aria-label="ACP Session" className={styles.icon} data-ascend-session-menu="" type="button">
						<MoreHorizIcon />
					</button>
				}
			/>
			<Menu.Portal>
				<Menu.Positioner align="start" sideOffset={6}>
					<Menu.Popup data-ascend-menu={item.id}>
						<AcpSessionItems item={item} shell={shell} />
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

type QuickProps = { id: Session["id"]; set: Shell["triage"]["set"] };
function SnoozeItems({ id, set }: QuickProps) {
	return (
		<>
			{SNOOZES.map(([label, ms]) => (
				<Item
					icon={HistoryIcon}
					key={label}
					onPress={() => set({ session: id, settled: false, snoozedUntil: Date.now() + ms })}
				>
					{label}
				</Item>
			))}
		</>
	);
}

export const QuickActions = memo(function QuickActions({
	id,
	set,
	working,
	snoozed,
	settled,
}: QuickProps & { working: boolean; snoozed: boolean; settled: boolean }) {
	const label = settled ? "Unsettle" : "Settle";
	return (
		<span className={styles.quick}>
			{snoozed ? (
				<button
					type="button"
					aria-label="Wake"
					title="Wake now"
					onClick={() => set({ session: id, snoozedUntil: 0, settled: false })}
				>
					<UndoIcon />
				</button>
			) : (
				<Menu.Root>
					<Menu.Trigger
						render={
							<button aria-label="Snooze" title="Snooze" type="button">
								<HistoryIcon />
							</button>
						}
					/>
					<Menu.Portal>
						<Menu.Positioner align="end" sideOffset={4}>
							<Menu.Popup data-ascend-snooze={id}>
								<SnoozeItems id={id} set={set} />
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			)}
			{working ? null : (
				<button
					aria-label={label}
					title={label}
					type="button"
					onClick={() => set({ session: id, settled: !settled, snoozedUntil: 0 })}
				>
					{settled ? <UndoIcon /> : <TaskAltIcon />}
				</button>
			)}
		</span>
	);
});
