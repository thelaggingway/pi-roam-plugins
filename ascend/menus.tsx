// The two menus at the window's top right (on a phone, in its bar): Views, every view, page and way to start in one
// searched list; Layout, the five designs, mixed as one likes, with the theme, the rows' density and the background.

import { SegmentedControl } from "@earendil-works/elanor-react";
import type { ThingId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	AddIcon,
	AppsIcon,
	BoltIcon,
	CheckIcon,
	ComputerIcon,
	HistoryIcon,
	homePath,
	KeyboardIcon,
	KeyIcon,
	LayersIcon,
	LinkIcon,
	NeurologyIcon,
	OpenInFullIcon,
	OpenInNewIcon,
	PersonIcon,
	PlugConnectIcon,
	Popover,
	PublicIcon,
	SettingsIcon,
	useAction,
	usePopup,
	useRegistry,
	useThings,
	ViewColumn2Icon,
} from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute, PluginsApp, Theme } from "@earendil-works/pi-roam/v1/web/chrome";
import { useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import { PreferenceSections, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { type ComponentType, type ReactNode, useState } from "react";
import styles from "./ascend.module.css";
import { DESIGNS, type Design, SCENES, sceneOfLook } from "./look.ts";
import { ALL_SETTINGS, sessionSpot } from "./route.ts";
import { Scene } from "./scenes.tsx";
import type { Shell } from "./shell.tsx";

type MenuProps = { readonly shell: Shell; readonly side: "top" | "bottom"; readonly children: ReactNode };

/** One line of the directory: a move inside Ascend, or a page of Pi's own outside it. */
type Entry = {
	readonly id: string;
	readonly label: string;
	readonly note?: string;
	readonly icon?: ComponentType;
	readonly hue?: string | undefined;
	readonly current?: boolean;
	readonly to: (() => void) | string;
};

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
	const { views, spot, go, sessions, zen } = shell;
	const [query, setQuery] = useState("");
	const sections: readonly (readonly [string, readonly Entry[]])[] = [
		[
			"Workspace",
			[
				...views.map(
					({ id, label, description, icon, hue }): Entry => ({
						id,
						label,
						note: description,
						icon,
						hue,
						current: id === spot.view,
						to: () => go({ view: id, piece: [] }),
					}),
				),
				{ id: "zen", label: "Zen mode", note: "Only what you are looking at", icon: OpenInFullIcon, to: zen },
			],
		],
		["Start", [{ id: "new", label: "New session", icon: AddIcon, to: () => go({ view: "new", piece: [] }) }]],
		[
			"Sessions",
			sessions.rows.slice(0, query === "" ? 4 : 12).map(
				(session): Entry => ({
					id: session.id,
					label: session.name,
					to: () => go(sessionSpot(session.id)),
				}),
			),
		],
	];
	const words = query.toLowerCase().split(/\s+/);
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
		if (typeof to === "string") location.assign(to);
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
							// Pi's own pages and sections are addresses: a link opens elsewhere too, as any does.
							return typeof to === "string" ? (
								<a {...same} href={to} key={id} onClick={close}>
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

/** Every settings page there is: the person's own sections, Pi's things, Pi itself. One that isn't here isn't listed. */
function useSettings({ go, spot, pi }: Shell): readonly Entry[] {
	const mine = useModalRouteHref();
	const things = useThings(pi);
	const providers = useThings(pi, { kind: ModelProvider });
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
	const rows = things.kind === "ready" ? things.rows : [];
	const provider = providers.kind === "ready" ? providers.rows[0] : undefined;
	return [
		own("appearance", "Appearance", ViewColumn2Icon, "Layout, background, theme"),
		own("preferences", "Preferences", SettingsIcon, "Theme, language, transcript"),
		own("keys", "Keybindings", KeyboardIcon, "Every keyboard shortcut"),
		...(presets ? [own("presets", "Presets", BoltIcon, "Models under an @name")] : []),
		own("profile", "Profile", PersonIcon, "Your name and role"),
		own("another-device", "Add a device", LinkIcon, "Sign in on another device"),
		own("sign-ins", "Sign-ins", HistoryIcon, "Browsers and devices signed in as you"),
		...(provider === undefined
			? []
			: [thing("providers", "Providers", NeurologyIcon, "Your model provider", provider.thing)]),
		...AT_PI.flatMap(([id, label, kind, icon, note]) => {
			const row = rows.find((one) => one.kind === kind);
			return row === undefined ? [] : [thing(id, label, icon, note, row.thing)];
		}),
		{ id: "plugins", label: "Plugins", icon: AppsIcon, note: "What this Pi runs", to: homePath([], PluginsApp) },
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

export function LayoutMenu({ shell, side, children }: MenuProps) {
	const popup = usePopup();
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger aria-label="Layout" className={styles.menuButton} data-ascend-layout-menu="">
				{children}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="end" side={side} sideOffset={6}>
					<Popover.Popup aria-label="Layout" className={styles.layouts}>
						<Layouts look={shell.look} setLook={shell.setLook} />
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

/** The look as a person sets it: in the Layout menu, and as the Appearance section of their settings. */
export function Layouts({ look, setLook }: Pick<Shell, "look" | "setLook">) {
	const [theme, setTheme] = usePreference(Theme);
	const action = useAction();
	return (
		<>
			<h2>Ascend layouts</h2>
			{DESIGNS.map(({ key, label, sidebar, home }) => (
				<button
					aria-pressed={look.sidebar === key && look.home === key}
					className={styles.layout}
					data-ascend-design={key}
					key={key}
					onClick={() => setLook({ sidebar: key, home: key })}
					type="button"
				>
					<Thumbnail design={key} />
					<span className={styles.names}>
						<span>
							<b>{label}</b> · {sidebar}
						</span>
						<small>Home: {home.toLowerCase()}</small>
					</span>
				</button>
			))}
			<hr />
			<h2>Mix and match</h2>
			<div className={styles.mix}>
				{(["sidebar", "home"] as const).map((part) => (
					<label key={part}>
						{part === "sidebar" ? "Sidebar" : "Home"}
						<select
							data-ascend-mix={part}
							onChange={(event) => setLook({ [part]: event.currentTarget.value as Design })}
							value={look[part]}
						>
							{DESIGNS.map(({ key, label }) => (
								<option key={key} value={key}>
									{label}
								</option>
							))}
						</select>
					</label>
				))}
			</div>
			<hr />
			<div className={styles.setting}>
				Session rows
				<SegmentedControl.Root
					aria-label="Session rows"
					density="compact"
					onValueChange={([next]) => next !== undefined && setLook({ compact: next === "compact" })}
					value={[look.compact ? "compact" : "comfortable"]}
				>
					<SegmentedControl.Item value="comfortable">Comfortable</SegmentedControl.Item>
					<SegmentedControl.Item value="compact">Compact</SegmentedControl.Item>
				</SegmentedControl.Root>
			</div>
			<div className={styles.setting}>
				Theme
				<SegmentedControl.Root
					aria-label="Theme"
					density="compact"
					onValueChange={([next]) => {
						if (next === "light" || next === "dark" || next === "system")
							void action.overlap((ctx) => setTheme(next, ctx));
					}}
					value={[theme]}
				>
					<SegmentedControl.Item value="light">Light</SegmentedControl.Item>
					<SegmentedControl.Item value="dark">Dark</SegmentedControl.Item>
					<SegmentedControl.Item value="system">System</SegmentedControl.Item>
				</SegmentedControl.Root>
			</div>
			<hr />
			<h2>Background</h2>
			<div className={styles.swatches}>
				{SCENES.map(({ key, label }) => (
					<button
						aria-pressed={sceneOfLook(look) === key}
						data-ascend-scene={key}
						key={key}
						onClick={() => setLook({ scene: key })}
						type="button"
					>
						<Scene scene={key} small />
						{label}
					</button>
				))}
			</div>
		</>
	);
}

/** A design drawn small, in the live palette. */
function Thumbnail({ design }: { readonly design: Design }) {
	const side = { ridge: 21, vista: 8, traverse: 24, drift: 24, horizon: 21 }[design];
	const box = design === "vista" ? [14, 14, 25, 12] : [side + 11, design === "drift" ? 20 : 16, 72 - side - 20, 9];
	return (
		<svg aria-hidden="true" className={styles.thumbnail} viewBox="0 0 72 46">
			<path
				d={design === "horizon" ? "M0 0h72v15l-13-4-12 5-14-4-12 3-21-6z" : "M0 46V36l12 5 13-2 14-1 33-7v15z"}
				data-part="peak"
			/>
			<rect
				data-part="side"
				height={design === "drift" ? 41 : 46}
				rx={design === "drift" ? 3 : 0}
				width={design === "drift" ? 20 : side}
				x={design === "drift" ? 2.5 : 0}
				y={design === "drift" ? 2.5 : 0}
			/>
			{design === "traverse" ? <rect data-part="accent" height="46" width="7" /> : null}
			{design === "vista"
				? null
				: [9, 16, 23, 30, 37].map((y) => (
						<rect
							data-part="line"
							height="1.6"
							key={y}
							rx="0.8"
							width={design === "traverse" ? 11 : 13}
							x={design === "traverse" ? 10 : design === "drift" ? 6 : 4}
							y={y}
						/>
					))}
			<rect data-part="box" height={box[3]} rx="2.2" width={box[2]} x={box[0]} y={box[1]} />
			{design === "vista"
				? [14, 18.5, 23].map((y) => <rect data-part="line" height="1.6" key={y} rx="0.8" width="21" x="45" y={y} />)
				: null}
		</svg>
	);
}
