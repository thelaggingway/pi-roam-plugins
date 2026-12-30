// Centered single-column Command Palette (`⌘K` / `Ctrl+K` / `Alt+K` or top-right trigger):
// Shows 2–3 Quick actions, top 3 Workspace views (+ expandable "All views"), top 3 Settings (+ expandable "All settings"),
// and ZERO Sessions when empty. Typing immediately searches across everything (views, actions, grouping, settings, sessions).

import type { ThingId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	AddIcon,
	AppsIcon,
	BoltIcon,
	CheckIcon,
	ChevronRightIcon,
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
	PublicIcon,
	SearchIcon,
	SettingsIcon,
	SmartToyIcon,
	useCommandKeys,
	usePreHold,
	useRegistry,
	useThings,
	ViewColumn2Icon,
} from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute, PluginsApp } from "@earendil-works/pi-roam/v1/web/chrome";
import { useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import { PreferenceSections } from "@earendil-works/pi-roam/v1/web/preferences";
import { type ComponentType, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AcpProviderKind } from "../acp/contract.ts";
import { prepareSession } from "../shared/sessions/ahead.ts";
import { acpHarnessLabel, acpStatusToState } from "./acp-sessions.tsx";
import styles from "./ascend.module.css";
import { NewSessionCommand, NextWaitingCommand, ToggleZenCommand } from "./commands.web.ts";
import { directoryRows } from "./directory.ts";
import { ALL_SETTINGS, acpSpot, sessionSpot } from "./route.ts";
import type { Shell } from "./shell.tsx";

type MenuProps = {
	readonly shell: Shell;
	readonly side?: "top" | "bottom";
	readonly open?: boolean;
	readonly onOpenChange?: (open: boolean) => void;
	readonly children: ReactNode;
};

type Entry = {
	readonly id: string;
	readonly label: string;
	readonly note?: string;
	readonly keywords?: string;
	readonly icon?: ComponentType;
	readonly command?: Command | undefined;
	readonly current?: boolean;
	readonly indented?: boolean;
	readonly expandKey?: "views" | "settings";
	readonly expanded?: boolean;
	readonly prepare?: () => void;
	readonly to: (() => void) | string;
};

const USAGE_KEY = "ascend:palette-usage:v1";

function readUsage(): Record<string, number> {
	try {
		const raw = localStorage.getItem(USAGE_KEY);
		if (!raw) return {};
		const parsed = JSON.parse(raw) as Record<string, unknown>;
		const out: Record<string, number> = {};
		for (const [k, v] of Object.entries(parsed)) {
			if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
		}
		return out;
	} catch {
		return {};
	}
}

function recordUsage(id: string): void {
	try {
		const next = readUsage();
		next[id] = (next[id] ?? 0) + 1;
		localStorage.setItem(USAGE_KEY, JSON.stringify(next));
	} catch {
		/* Storage unavailable */
	}
}

function ShortcutBadge({ command }: { readonly command: Command }) {
	const label = useCommandKeys(command);
	if (label === null) return null;
	return <kbd className={styles.kbd}>{label}</kbd>;
}

export function ViewsMenu({ shell, open, onOpenChange, children }: MenuProps) {
	const [localOpen, setLocalOpen] = useState(false);
	const isOpen = open ?? localOpen;
	const setOpen = onOpenChange ?? setLocalOpen;
	const triggerRef = useRef<HTMLButtonElement>(null);

	const close = () => {
		setOpen(false);
		requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
	};

	return (
		<>
			<button
				aria-expanded={isOpen}
				aria-haspopup="dialog"
				className={styles.paletteTrigger}
				data-ascend-views=""
				onClick={() => setOpen(!isOpen)}
				ref={triggerRef}
				type="button"
			>
				{children}
			</button>
			{isOpen && typeof document !== "undefined"
				? createPortal(
						<div className={styles.paletteBackdrop} data-ascend-palette-backdrop="">
							<button
								aria-label="Close command palette"
								className={styles.paletteBackdropBtn}
								onClick={close}
								tabIndex={-1}
								type="button"
							/>
							<PaletteBody close={close} shell={shell} />
						</div>,
						document.body,
					)
				: null}
		</>
	);
}

const DEFAULT_TOP_VIEWS = ["projects", "feed", "swarm", "fleet", "stats"];
const DEFAULT_TOP_SETTINGS = ["appearance", "providers", "plugins", "preferences"];

function PaletteBody({ shell, close }: { readonly shell: Shell; readonly close: () => void }) {
	const { views, spot, go, sessions, acpSessions, zen, setLook, look } = shell;
	const preHold = usePreHold();
	const inputRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const [query, setQuery] = useState("");
	const [activeIdx, setActiveIdx] = useState(0);
	const [expanded, setExpanded] = useState<ReadonlySet<"views" | "settings">>(() => new Set());
	const usage = useMemo(() => readUsage(), []);

	useEffect(() => {
		inputRef.current?.focus();
	}, []);

	const allSettings = useSettings(shell);
	const trimmed = query.trim();
	const words = useMemo(() => trimmed.toLowerCase().split(/\s+/).filter(Boolean), [trimmed]);
	const searching = words.length > 0;

	const waitingPi = sessions.rows.find((s) => s.state === "waiting" || s.state === "failed");
	const waitingAcp = acpSessions.find((item) => {
		const s = acpStatusToState(item.status);
		return s === "waiting" || s === "failed";
	});

	const quickActions = useMemo<Entry[]>(
		() => [
			...(waitingPi || waitingAcp
				? [
						{
							id: "next-waiting",
							label: `Jump to waiting: ${waitingPi?.name ?? waitingAcp?.name ?? "session"}`,
							note: "Open the next thread waiting for your input",
							keywords: "waiting attention approval next",
							icon: BoltIcon,
							command: NextWaitingCommand,
							to: () =>
								waitingPi
									? go(sessionSpot(waitingPi.id))
									: waitingAcp
										? go(acpSpot(waitingAcp.id, waitingAcp.workspace))
										: undefined,
						},
					]
				: []),
			{
				id: "new-session",
				label: "New session",
				note: "Start a Pi, InstaBox VM, or ACP thread",
				keywords: "create start thread chat",
				icon: AddIcon,
				command: NewSessionCommand,
				to: () => go({ view: "new", piece: [] }),
			},
			{
				id: "zen",
				label: "Zen mode",
				note: "Hide sidebar and header for full focus",
				keywords: "focus distraction free fullscreen",
				icon: OpenInFullIcon,
				command: ToggleZenCommand,
				to: zen,
			},
		],
		[waitingPi, waitingAcp, go, zen],
	);

	// Search-only grouping commands (sidebar already has the inline group bar).
	const groupingActions = useMemo<Entry[]>(
		() => [
			{
				id: "group-project",
				label: "Group sidebar by Project",
				keywords: "sort organize sections project",
				icon: LayersIcon,
				current: (look.sections ?? "project") === "project",
				to: () => setLook({ sections: "project" }),
			},
			{
				id: "group-env",
				label: "Group sidebar by Environment",
				keywords: "sort organize sections machine vm host env",
				icon: ComputerIcon,
				current: look.sections === "environment",
				to: () => setLook({ sections: "environment" }),
			},
			{
				id: "group-date",
				label: "Group sidebar by Date",
				keywords: "sort organize sections today yesterday date time",
				icon: HistoryIcon,
				current: look.sections === "date",
				to: () => setLook({ sections: "date" }),
			},
			{
				id: "group-recent",
				label: "Group sidebar by Recent (flat)",
				keywords: "sort organize sections flat newest",
				icon: HistoryIcon,
				current: look.sections === "none",
				to: () => setLook({ sections: "none" }),
			},
		],
		[look.sections, setLook],
	);

	const allViewEntries = useMemo<Entry[]>(
		() =>
			views.map(
				({ id, label, description, icon, command }): Entry => ({
					id: `view:${id}`,
					label,
					note: description,
					keywords: `workspace view ${id}`,
					icon,
					command,
					current: id === spot.view,
					to: () => go({ view: id, piece: [] }),
				}),
			),
		[views, spot.view, go],
	);

	const sessionEntries = useMemo<Entry[]>(() => {
		if (!searching) return [];
		return [
			...directoryRows(sessions.rows, words).map(
				(session): Entry => ({
					id: `session:${session.id}`,
					label: session.name,
					note: session.projectName === "No project" ? "Host" : session.projectName,
					keywords: "thread session chat",
					prepare: () => prepareSession(preHold, session.id, session.row),
					to: () => go(sessionSpot(session.id)),
				}),
			),
			...directoryRows(acpSessions, words, (item) => acpHarnessLabel(item.harness)).map(
				(item): Entry => ({
					id: `acp:${item.id}`,
					label: item.name,
					note: `${acpHarnessLabel(item.harness)} · Host`,
					keywords: `acp thread session ${item.harness}`,
					icon: SmartToyIcon,
					to: () => go(acpSpot(item.id, item.workspace)),
				}),
			),
		].slice(0, 5);
	}, [searching, sessions.rows, acpSessions, words, preHold, go]);

	const toggleExpand = useCallback((key: "views" | "settings") => {
		setExpanded((prev) => {
			const next = new Set(prev);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	}, []);

	const groups = useMemo<{ readonly title: string; readonly items: readonly Entry[] }[]>(() => {
		const matches = (entry: Entry) =>
			words.every((w) => `${entry.label} ${entry.note ?? ""} ${entry.keywords ?? ""}`.toLowerCase().includes(w));

		if (searching) {
			const list: { readonly title: string; readonly items: readonly Entry[] }[] = [];
			const matchedActions = [...quickActions, ...groupingActions].filter(matches);
			const matchedViews = allViewEntries.filter(matches);
			const matchedSettings = allSettings.filter(matches);
			if (matchedActions.length > 0) list.push({ title: "Actions", items: matchedActions });
			if (matchedViews.length > 0) list.push({ title: "Workspace", items: matchedViews });
			if (matchedSettings.length > 0) list.push({ title: "Settings", items: matchedSettings });
			if (sessionEntries.length > 0) list.push({ title: "Sessions", items: sessionEntries });
			return list;
		}

		// Empty-query curated default: top 3 views (by usage, excluding current view) + expandable rest.
		const rankView = (entry: Entry) => {
			const rawId = entry.id.replace(/^view:/, "");
			const used = usage[entry.id] ?? 0;
			const fallbackIdx = DEFAULT_TOP_VIEWS.indexOf(rawId);
			return used * 100 + (fallbackIdx === -1 ? 0 : 20 - fallbackIdx);
		};
		const candidates = allViewEntries.filter((e) => !e.current);
		const sortedViews = [...candidates].sort((a, b) => rankView(b) - rankView(a));
		const topViews = sortedViews.slice(0, 3);
		const topViewIds = new Set(topViews.map((e) => e.id));
		const restViews = allViewEntries
			.filter((e) => !topViewIds.has(e.id))
			.map((e): Entry => ({ ...e, indented: true }));
		const viewsOpen = expanded.has("views");
		const workspaceItems: Entry[] = [
			...topViews,
			...(restViews.length > 0
				? [
						{
							id: "expand:views",
							label: viewsOpen ? "Hide extra views" : `All views (${allViewEntries.length})`,
							icon: ChevronRightIcon,
							expandKey: "views" as const,
							expanded: viewsOpen,
							to: () => {},
						},
						...(viewsOpen ? restViews : []),
					]
				: []),
		];

		// Top 3 settings (by usage, defaulting to Appearance, Providers, Plugins) + expandable rest.
		const rankSetting = (entry: Entry) => {
			const used = usage[entry.id] ?? 0;
			const fallbackIdx = DEFAULT_TOP_SETTINGS.indexOf(entry.id);
			return used * 100 + (fallbackIdx === -1 ? 0 : 20 - fallbackIdx);
		};
		const sortedSettings = [...allSettings].sort((a, b) => rankSetting(b) - rankSetting(a));
		const topSettings = sortedSettings.slice(0, 3);
		const topSettingIds = new Set(topSettings.map((e) => e.id));
		const restSettings = allSettings
			.filter((e) => !topSettingIds.has(e.id))
			.map((e): Entry => ({ ...e, indented: true }));
		const settingsOpen = expanded.has("settings");
		const settingsItems: Entry[] = [
			...topSettings,
			...(restSettings.length > 0
				? [
						{
							id: "expand:settings",
							label: settingsOpen ? "Hide extra settings" : `All settings (${allSettings.length})`,
							icon: ChevronRightIcon,
							expandKey: "settings" as const,
							expanded: settingsOpen,
							to: () => {},
						},
						...(settingsOpen ? restSettings : []),
					]
				: []),
		];

		return [
			{ title: "Quick actions", items: quickActions },
			{ title: "Workspace", items: workspaceItems },
			{ title: "Settings", items: settingsItems },
		].filter((g) => g.items.length > 0);
	}, [searching, words, quickActions, groupingActions, allViewEntries, allSettings, sessionEntries, usage, expanded]);

	const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
	const safeIndex = flat.length === 0 ? -1 : Math.min(activeIdx, flat.length - 1);
	const highlighted = safeIndex >= 0 ? flat[safeIndex] : undefined;

	useEffect(() => {
		if (safeIndex < 0) return;
		const el = listRef.current?.querySelectorAll<HTMLElement>("[role=option]")[safeIndex];
		el?.scrollIntoView({ block: "nearest" });
	}, [safeIndex]);

	const execute = (entry: Entry) => {
		if (entry.expandKey !== undefined) {
			toggleExpand(entry.expandKey);
			return;
		}
		recordUsage(entry.id);
		close();
		if (typeof entry.to === "string") navigate(entry.to);
		else entry.to();
	};

	const onKeyDown = (event: React.KeyboardEvent) => {
		if (event.key === "Escape") {
			event.preventDefault();
			if (query !== "") setQuery("");
			else close();
			return;
		}
		if (event.key === "ArrowDown") {
			event.preventDefault();
			if (flat.length > 0) setActiveIdx((i) => (i + 1) % flat.length);
			return;
		}
		if (event.key === "ArrowUp") {
			event.preventDefault();
			if (flat.length > 0) setActiveIdx((i) => (i - 1 + flat.length) % flat.length);
			return;
		}
		if (event.key === "ArrowRight" && highlighted?.expandKey !== undefined && !highlighted.expanded) {
			event.preventDefault();
			toggleExpand(highlighted.expandKey);
			return;
		}
		if (event.key === "ArrowLeft" && highlighted?.expandKey !== undefined && highlighted.expanded) {
			event.preventDefault();
			toggleExpand(highlighted.expandKey);
			return;
		}
		if (event.key === "Enter" && highlighted !== undefined) {
			event.preventDefault();
			execute(highlighted);
		}
	};

	let cursor = 0;
	return (
		<div
			aria-label="Command palette"
			aria-modal="true"
			className={styles.paletteDialog}
			data-ascend-directory=""
			onKeyDown={onKeyDown}
			role="dialog"
		>
			<div className={styles.paletteInner}>
				<div className={styles.paletteInputRow}>
					<SearchIcon />
					<input
						aria-label="Search views, actions, and settings"
						className={styles.paletteInput}
						onChange={(event) => {
							setQuery(event.currentTarget.value);
							setActiveIdx(0);
						}}
						placeholder="Search views, actions, settings, or threads…"
						ref={inputRef}
						value={query}
					/>
					<kbd className={styles.kbd}>Esc</kbd>
				</div>

				<div className={styles.paletteList} ref={listRef} role="listbox">
					{groups.map((group) => (
						<div className={styles.paletteGroup} key={group.title}>
							<div className={styles.paletteSectionTitle}>{group.title}</div>
							{group.items.map((entry) => {
								const idx = cursor++;
								const isActive = idx === safeIndex;
								const Icon = entry.icon;
								return (
									<button
										aria-selected={isActive}
										className={styles.paletteRow}
										data-ascend-entry={entry.id}
										data-expanded={entry.expanded ? "" : undefined}
										data-indented={entry.indented ? "" : undefined}
										data-palette-active={isActive ? "" : undefined}
										key={entry.id}
										onClick={() => execute(entry)}
										onMouseEnter={() => setActiveIdx(idx)}
										onPointerDown={(event) => {
											if (event.button === 0) entry.prepare?.();
										}}
										role="option"
										type="button"
									>
										<span className={styles.paletteRowIcon}>{Icon ? <Icon /> : null}</span>
										<span className={styles.paletteRowLabel}>{entry.label}</span>
										{isActive && entry.note ? (
											<span className={styles.paletteRowNote}>{entry.note}</span>
										) : null}
										{entry.command ? <ShortcutBadge command={entry.command} /> : null}
										{entry.current ? (
											<span className={styles.paletteRowCheck}>
												<CheckIcon />
											</span>
										) : null}
									</button>
								);
							})}
						</div>
					))}
					{flat.length === 0 ? <p className={styles.paletteEmpty}>No matches for “{trimmed}”.</p> : null}
				</div>

				<div className={styles.paletteFoot}>
					<span>
						<kbd>↑↓</kbd> navigate
					</span>
					<span>
						<kbd>↵</kbd> open
					</span>
					<span>
						<kbd>→</kbd> expand
					</span>
					<span>
						<kbd>esc</kbd> {query ? "clear" : "close"}
					</span>
				</div>
			</div>
		</div>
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
		keywords: "settings preferences theme",
		to: mine(MeModalRoute, [id]),
	});
	const thing = (id: string, label: string, icon: ComponentType, note: string, at: ThingId): Entry => ({
		id,
		label,
		icon,
		note,
		keywords: "settings",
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
			keywords: "settings extensions",
			to: homePath([], PluginsApp),
		},
		{
			id: "settings",
			label: "All Pi settings",
			icon: LayersIcon,
			note: "Global Pi Roam configuration",
			keywords: "settings global",
			current: spot.view === "settings" && spot.piece[0] === "all",
			to: () => go(ALL_SETTINGS),
		},
		{
			id: "coding",
			label: "Pi's own app",
			icon: OpenInNewIcon,
			note: "Switch to stock Pi Roam interface",
			keywords: "stock pi coding",
			to: homePath([], CodingApp),
		},
	];
}
