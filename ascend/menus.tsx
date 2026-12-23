// The Views switcher at the window's top right and footer: every enabled view, recent sessions (Pi + ACP),
// and the full Settings grid in one searched directory. Layout menu and duplicate Start section removed.

import type { ThingId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	AppsIcon,
	BoltIcon,
	CheckIcon,
	type Command,
	CompressIcon,
	ComputerIcon,
	HistoryIcon,
	homePath,
	KeyboardIcon,
	KeyIcon,
	LayersIcon,
	LinkIcon,
	NeurologyIcon,
	navigate,
	OpenInFullIcon,
	OpenInNewIcon,
	PersonIcon,
	PlugConnectIcon,
	Popover,
	PublicIcon,
	SettingsIcon,
	SmartToyIcon,
	useCommandKeys,
	usePopup,
	usePreHold,
	useRegistry,
	useThings,
	ViewColumn2Icon,
} from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute, PluginsApp } from "@earendil-works/pi-roam/v1/web/chrome";
import { useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import { PreferenceSections } from "@earendil-works/pi-roam/v1/web/preferences";
import { type ComponentType, type ReactNode, useState } from "react";
import { AcpProviderKind } from "../acp/contract.ts";
import { prepareSession } from "../shared/sessions/ahead.ts";
import { acpHarnessLabel } from "./acp-sessions.tsx";
import styles from "./ascend.module.css";
import { ToggleZenCommand } from "./commands.web.ts";
import { directoryRows } from "./directory.ts";
import { ALL_SETTINGS, acpSpot, sessionSpot } from "./route.ts";
import type { Shell } from "./shell.tsx";

type MenuProps = { readonly shell: Shell; readonly side: "top" | "bottom"; readonly children: ReactNode };

/** One line of the directory: a move inside Ascend, or a page of Pi's own outside it. */
type Entry = {
	readonly id: string;
	readonly label: string;
	readonly note?: string;
	readonly icon?: ComponentType;
	readonly hue?: string | undefined;
	readonly command?: Command | undefined;
	readonly current?: boolean;
	readonly prepare?: () => void;
	readonly to: (() => void) | string;
};

function ShortcutBadge({ command }: { readonly command: Command }) {
	const label = useCommandKeys(command);
	if (label === null) return null;
	return <kbd className={styles.kbd}>{label}</kbd>;
}

export function ViewsMenu({ shell, side, children }: MenuProps) {
	const popup = usePopup();
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger className={styles.menuButton} data-ascend-views="">
				{children}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="end" side={side} sideOffset={6}>
					<Popover.Popup aria-label="Views" className={styles.directory} data-ascend-directory="">
						<Directory close={() => popup.onOpenChange(false)} shell={shell} />
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function Directory({ shell, close }: { readonly shell: Shell; readonly close: () => void }) {
	const { views, spot, go, sessions, acpSessions, zen } = shell;
	const preHold = usePreHold();
	const [query, setQuery] = useState("");
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	const recentEntries: Entry[] = [
		...directoryRows(sessions.rows, words).map(
			(session): Entry => ({
				id: session.id,
				label: session.name,
				prepare: () => prepareSession(preHold, session.id, session.row),
				to: () => go(sessionSpot(session.id)),
			}),
		),
		...directoryRows(acpSessions, words, (item) => acpHarnessLabel(item.harness)).map(
			(item): Entry => ({
				id: `acp:${item.id}`,
				label: item.name,
				note: acpHarnessLabel(item.harness),
				icon: SmartToyIcon,
				to: () => go(acpSpot(item.id, item.workspace)),
			}),
		),
	];
	const sections: readonly (readonly [string, readonly Entry[]])[] = [
		[
			"Workspace",
			[
				...views.map(
					({ id, label, description, icon, hue, command }): Entry => ({
						id,
						label,
						note: description,
						icon,
						hue,
						command,
						current: id === spot.view,
						to: () => go({ view: id, piece: [] }),
					}),
				),
				{
					id: "zen",
					label: "Zen mode",
					note: "Only what you are looking at",
					icon: OpenInFullIcon,
					command: ToggleZenCommand,
					to: zen,
				},
			],
		],
		["Sessions", recentEntries],
	];
	const found = sections
		.map(([title, entries]) => {
			const held = entries.filter(({ label, note = "" }) =>
				words.every((word) => `${label} ${note}`.toLowerCase().includes(word)),
			);
			return [title, held] as const;
		})
		.filter(([, entries]) => entries.length > 0);
	const settings = useSettings(shell).filter(({ label, note = "" }) =>
		words.every((word) => `${label} ${note} settings`.toLowerCase().includes(word)),
	);
	const open = ({ to }: Entry) => {
		close();
		if (typeof to === "string") navigate(to);
		else to();
	};
	return (
		<>
			<input
				aria-label="Search views and pages"
				className={styles.search}
				onChange={(event) => setQuery(event.currentTarget.value)}
				onKeyDown={(event) => {
					const first = found[0]?.[1][0] ?? settings[0];
					if (event.key === "Enter" && first !== undefined) open(first);
				}}
				placeholder="Search views and pages"
				value={query}
			/>
			{found.map(([title, entries]) => (
				<section className={styles.directorySection} data-wide={title === "Workspace" ? "" : undefined} key={title}>
					<h2>{title}</h2>
					<div>
						{entries.map((entry) => {
							const { id, label, note, icon: Icon, hue, current } = entry;
							return (
								<button
									aria-current={current === true ? "page" : undefined}
									data-ascend-entry={id}
									key={id}
									onClick={() => open(entry)}
									onPointerDown={(event) => {
										if (event.button === 0) entry.prepare?.();
									}}
									type="button"
								>
									{Icon === undefined ? null : (
										<span className={styles.viewIcon} style={{ color: current === true ? undefined : hue }}>
											<Icon />
										</span>
									)}
									<span className={styles.names}>
										<span>{label}</span>
										{note === undefined ? null : <small>{note}</small>}
									</span>
									{entry.command === undefined ? null : <ShortcutBadge command={entry.command} />}
									{current === true ? <CheckIcon /> : null}
								</button>
							);
						})}
					</div>
				</section>
			))}
			{settings.length === 0 ? null : (
				<section className={styles.settingsSection} data-ascend-settings="">
					<h2>Settings</h2>
					<div>
						{settings.map(({ id, label, note, icon: Icon, current, to }) => {
							const inner = (
								<>
									{Icon === undefined ? null : <Icon />}
									<span>{label}</span>
								</>
							);
							const same = {
								"aria-current": current === true ? ("page" as const) : undefined,
								"data-ascend-entry": id,
								title: note,
							};
							return typeof to === "string" ? (
								<a
									{...same}
									href={to}
									key={id}
									onClick={(event) => {
										if (
											event.metaKey ||
											event.ctrlKey ||
											event.shiftKey ||
											event.altKey ||
											event.button !== 0
										)
											return;
										event.preventDefault();
										close();
										navigate(to);
									}}
								>
									{inner}
								</a>
							) : (
								<button {...same} key={id} onClick={() => open({ id, label, to })} type="button">
									{inner}
								</button>
							);
						})}
					</div>
				</section>
			)}
			{found.length + settings.length === 0 ? <p className={styles.quiet}>Nothing matches.</p> : null}
		</>
	);
}

/** Kinds whose one thing at Pi has settings worth a way of their own; by name, as `pi.json` names them. */
const AT_PI = [
	["environments", "Environment", "pi.environments.this-device", ComputerIcon, "The machine sessions work on"],
	["secrets", "Secrets", "pi.secrets.settings", KeyIcon, "Where Pi keeps keys"],
	["mcp", "MCP", "pi.mcp.files", PlugConnectIcon, "Servers whose tools agents get"],
	["address", "Public address", "pi.public-address.address", PublicIcon, "The names this Pi answers on"],
] as const;

/** Every settings page there is: the person's own sections, Pi's things, ACP providers, Fleet controller, Pi itself. */
function useSettings({ go, spot, pi, fleet }: Shell): readonly Entry[] {
	const mine = useModalRouteHref();
	const things = useThings(pi);

	const own = (id: string, label: string, icon: ComponentType, note: string): Entry => ({
		id,
		label,
		icon,
		note,
		to: mine(MeModalRoute, [id]),
	});
	const thing = (id: string, label: string, icon: ComponentType, note: string, at: ThingId): Entry => ({
		id,
		label,
		icon,
		note,
		current: spot.view === "settings" && spot.piece[0] === at,
		to: () => go({ view: "settings", piece: [at] }),
	});
	const sections = useRegistry(PreferenceSections) ?? [];
	const presets = sections.some(({ name }) => name === "presets");
	const hasCompaction = sections.some(({ name }) => name === "compaction");
	const rows = things.kind === "ready" ? things.rows : [];
	const provider = rows.find((row) => row.kind === ModelProvider.name);
	const acpProvider = rows.find((row) => row.kind === AcpProviderKind.name);
	return [
		own("appearance", "Appearance", ViewColumn2Icon, "Theme, custom colors, wallpaper"),
		own("preferences", "Preferences", SettingsIcon, "Theme, language, transcript"),
		own("keys", "Keybindings", KeyboardIcon, "Every keyboard shortcut"),
		...(presets ? [own("presets", "Presets", BoltIcon, "Favorite models, @aliases and compaction")] : []),
		...(hasCompaction ? [own("compaction", "Compaction", CompressIcon, "Global default auto-compact limit")] : []),
		own("profile", "Profile", PersonIcon, "Your name and role"),
		own("another-device", "Add a device", LinkIcon, "Sign in on another device"),
		own("sign-ins", "Sign-ins", HistoryIcon, "Browsers and devices signed in as you"),
		...(provider === undefined
			? []
			: [thing("providers", "Providers", NeurologyIcon, "Your model providers", provider.thing)]),
		...(acpProvider === undefined
			? []
			: [thing("acp", "ACP Agents", SmartToyIcon, "Antigravity & Mistral Vibe ACP", acpProvider.thing)]),
		...(fleet.controllerId === undefined
			? []
			: [thing("fleet", "InstaBox Fleet", ComputerIcon, "Cloud sandbox execution provider", fleet.controllerId)]),
		...AT_PI.flatMap(([id, label, kind, icon, note]) => {
			const row = rows.find((one) => one.kind === kind);
			return row === undefined ? [] : [thing(id, label, icon, note, row.thing)];
		}),
		{
			id: "plugins",
			label: "Plugins",
			icon: AppsIcon,
			note: "Toggle optional plugins live",
			to: homePath([], PluginsApp),
		},
		{
			id: "settings",
			label: "Global",
			icon: LayersIcon,
			note: "All of Pi's settings",
			current: spot.view === "settings" && spot.piece[0] === "all",
			to: () => go(ALL_SETTINGS),
		},
		{ id: "coding", label: "Pi's own app", icon: OpenInNewIcon, to: homePath([], CodingApp) },
	];
}
