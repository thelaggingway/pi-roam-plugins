// How Ascend looks to one person, on every device: row density, session grouping, adaptive Light+Dark theme
// presets, and customizable theme colors + wallpaper. Keeps optional legacy fields so older preferences decode cleanly.

import { bool, int, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { ascendPlugin } from "./plugin.ts";

export const WALLPAPER_MAX_BYTES = 1_500_000;

export const LookValue = obj({
	compact: bool(),
	/** How the sessions are grouped in the sidebar. */
	sections: opt(oneOf("none", "project", "group")),
	/** Optional adaptive Light+Dark preset id (defaults to `"default"`). */
	preset: opt(str({ max: 32 })),
	/** Optional user-chosen theme colors (`#rrggbb`, empty string = follow active preset / light-dark default). */
	accentColor: opt(str({ max: 32 })),
	backgroundColor: opt(str({ max: 32 })),
	foregroundColor: opt(str({ max: 32 })),
	/** Optional custom wallpaper (`https://`, `http://`, or `data:image/...;base64,...`). */
	wallpaperUrl: opt(str({ max: WALLPAPER_MAX_BYTES })),
	/** Wallpaper opacity percentage (0–60, default 18). */
	wallpaperOpacity: opt(int({ min: 0, max: 60 })),
	/** Wallpaper blur in px (0–24, default 4). */
	wallpaperBlur: opt(int({ min: 0, max: 24 })),
	// Legacy fields from the earlier 5-layout / 7-scene build, kept optional so existing preferences decode cleanly.
	sidebar: opt(str({ max: 32 })),
	home: opt(str({ max: 32 })),
	scenery: opt(bool()),
	scene: opt(str({ max: 32 })),
	everyView: opt(bool()),
	allViews: opt(bool()),
	byProject: opt(bool()),
});
export type Look = Static<typeof LookValue>;

export const DEFAULT_LOOK: Look = {
	compact: false,
	sections: "none",
	preset: "default",
	accentColor: "",
	backgroundColor: "",
	foregroundColor: "",
	wallpaperUrl: "",
	wallpaperOpacity: 18,
	wallpaperBlur: 4,
};

export const LookPreference = ascendPlugin.preference<Look>("look", {
	version: 1,
	schema: LookValue,
	default: DEFAULT_LOOK,
});

export type PaletteModeTokens = {
	readonly bg: string;
	readonly side: string;
	readonly surface: string;
	readonly fill: string;
	readonly fg: string;
	readonly muted: string;
	readonly accent: string;
	readonly accentText: string;
	readonly line: string;
};

export type ThemePreset = {
	readonly id: string;
	readonly label: string;
	readonly light: PaletteModeTokens;
	readonly dark: PaletteModeTokens;
};

/**
 * Curated adaptive Light + Dark UI presets. Every preset pairs high-contrast light and dark tokens via native CSS
 * `light-dark(...)` so switching Light, Dark, or System adapts instantaneously with zero flash.
 */
export const STARTER_PALETTES: readonly ThemePreset[] = [
	{
		id: "default",
		label: "Ascend Blue",
		light: {
			bg: "#ffffff",
			side: "#f6f8fc",
			surface: "#ffffff",
			fill: "#f1f5fb",
			fg: "#17223a",
			muted: "#566783",
			accent: "#1651ed",
			accentText: "#164ed3",
			line: "#dfe6f2",
		},
		dark: {
			bg: "#0b0f18",
			side: "#0e131e",
			surface: "#141c2b",
			fill: "#151d2c",
			fg: "#e6ebf5",
			muted: "#94a3bd",
			accent: "#3b6cf6",
			accentText: "#92b0ff",
			line: "#212c40",
		},
	},
	{
		id: "nord",
		label: "Nord Frost",
		light: {
			bg: "#f8fafc",
			side: "#eef2f7",
			surface: "#ffffff",
			fill: "#e5ecf4",
			fg: "#2e3440",
			muted: "#5c677d",
			accent: "#4c729c",
			accentText: "#3b5f87",
			line: "#d8e0ec",
		},
		dark: {
			bg: "#1d222c",
			side: "#232936",
			surface: "#283040",
			fill: "#2e3748",
			fg: "#eceff4",
			muted: "#9aa8be",
			accent: "#81a1c1",
			accentText: "#88c0d0",
			line: "#364154",
		},
	},
	{
		id: "emerald",
		label: "Emerald Pine",
		light: {
			bg: "#f9fcfb",
			side: "#eef6f3",
			surface: "#ffffff",
			fill: "#e4f1ec",
			fg: "#142923",
			muted: "#4d6b62",
			accent: "#0f7659",
			accentText: "#0c644b",
			line: "#d4e6df",
		},
		dark: {
			bg: "#0a1311",
			side: "#0e1a17",
			surface: "#142420",
			fill: "#182c27",
			fg: "#e4f2ee",
			muted: "#8fb0a6",
			accent: "#2eb88a",
			accentText: "#5eead4",
			line: "#213a33",
		},
	},
	{
		id: "catppuccin",
		label: "Catppuccin",
		light: {
			bg: "#f5f6fa",
			side: "#ebeef5",
			surface: "#ffffff",
			fill: "#e2e6f0",
			fg: "#3b3e56",
			muted: "#52556b",
			accent: "#5568e3",
			accentText: "#4052c9",
			line: "#d6dbe8",
		},
		dark: {
			bg: "#181825",
			side: "#1e1e2e",
			surface: "#242438",
			fill: "#2b2b40",
			fg: "#cdd6f4",
			muted: "#9399b2",
			accent: "#b4befe",
			accentText: "#cba6f7",
			line: "#363852",
		},
	},
	{
		id: "rose-pine",
		label: "Rosé Pine",
		light: {
			bg: "#faf4ed",
			side: "#f2e9e1",
			surface: "#fffaf3",
			fill: "#ece1d7",
			fg: "#454063",
			muted: "#5d5878",
			accent: "#9e4862",
			accentText: "#893852",
			line: "#dfdad9",
		},
		dark: {
			bg: "#191724",
			side: "#1f1d2e",
			surface: "#26233a",
			fill: "#2c2842",
			fg: "#e0def4",
			muted: "#908caa",
			accent: "#ebbcba",
			accentText: "#ebbcba",
			line: "#383450",
		},
	},
	{
		id: "tokyo",
		label: "Tokyo Dusk",
		light: {
			bg: "#f6f7fb",
			side: "#eceef6",
			surface: "#ffffff",
			fill: "#e3e6f2",
			fg: "#2a324b",
			muted: "#5b6482",
			accent: "#3d59a1",
			accentText: "#2f4a8f",
			line: "#d6dbeb",
		},
		dark: {
			bg: "#16161e",
			side: "#1a1b26",
			surface: "#202231",
			fill: "#26293b",
			fg: "#c0caf5",
			muted: "#848cb5",
			accent: "#7aa2f7",
			accentText: "#89b4fa",
			line: "#2f354d",
		},
	},
	{
		id: "everforest",
		label: "Everforest",
		light: {
			bg: "#fdf8eb",
			side: "#f4eedc",
			surface: "#fffcf4",
			fill: "#ebe4cf",
			fg: "#2f3a36",
			muted: "#525e57",
			accent: "#2f6b47",
			accentText: "#255939",
			line: "#ded6be",
		},
		dark: {
			bg: "#1e2326",
			side: "#252b2f",
			surface: "#2c3438",
			fill: "#343e42",
			fg: "#d3c6aa",
			muted: "#9da9a0",
			accent: "#83c092",
			accentText: "#a7c080",
			line: "#3d484d",
		},
	},
	{
		id: "amber",
		label: "Warm Paper",
		light: {
			bg: "#fcf9f4",
			side: "#f5efe6",
			surface: "#ffffff",
			fill: "#ede4d8",
			fg: "#2b2118",
			muted: "#73604e",
			accent: "#b45309",
			accentText: "#9a4508",
			line: "#e2d6c5",
		},
		dark: {
			bg: "#14110e",
			side: "#1a1612",
			surface: "#221d18",
			fill: "#2a241d",
			fg: "#f0e7dc",
			muted: "#a89886",
			accent: "#d97706",
			accentText: "#fbbf24",
			line: "#383027",
		},
	},
	{
		id: "gruvbox",
		label: "Gruvbox",
		light: {
			bg: "#fbf1c7",
			side: "#f2e5bc",
			surface: "#fdf6d8",
			fill: "#ebdbb2",
			fg: "#3c3836",
			muted: "#665c54",
			accent: "#af3a03",
			accentText: "#9d3203",
			line: "#d5c4a1",
		},
		dark: {
			bg: "#1d2021",
			side: "#242424",
			surface: "#282828",
			fill: "#32302f",
			fg: "#ebdbb2",
			muted: "#a89984",
			accent: "#d65d0e",
			accentText: "#fe8019",
			line: "#3c3836",
		},
	},
	{
		id: "solarized",
		label: "Solarized",
		light: {
			bg: "#fdf6e3",
			side: "#f4ecd6",
			surface: "#fffaf0",
			fill: "#eee8d5",
			fg: "#273a40",
			muted: "#4d6269",
			accent: "#1972b3",
			accentText: "#135d96",
			line: "#ded6c1",
		},
		dark: {
			bg: "#002b36",
			side: "#04323f",
			surface: "#073642",
			fill: "#0d404d",
			fg: "#eee8d5",
			muted: "#93a1a1",
			accent: "#2aa198",
			accentText: "#45c4ba",
			line: "#144957",
		},
	},
	{
		id: "linear",
		label: "Linear Indigo",
		light: {
			bg: "#fbfbfc",
			side: "#f3f4f7",
			surface: "#ffffff",
			fill: "#eaecf2",
			fg: "#181920",
			muted: "#5f6375",
			accent: "#5e6ad2",
			accentText: "#4d58bf",
			line: "#dfe1ea",
		},
		dark: {
			bg: "#0b0c10",
			side: "#101218",
			surface: "#161822",
			fill: "#1c1f2b",
			fg: "#eef0f7",
			muted: "#8c92a8",
			accent: "#717ce8",
			accentText: "#98a1ff",
			line: "#252938",
		},
	},
	{
		id: "mono",
		label: "Monochrome",
		light: {
			bg: "#ffffff",
			side: "#f5f5f5",
			surface: "#ffffff",
			fill: "#ececec",
			fg: "#18181b",
			muted: "#63636b",
			accent: "#27272a",
			accentText: "#18181b",
			line: "#e0e0e4",
		},
		dark: {
			bg: "#09090b",
			side: "#111114",
			surface: "#18181c",
			fill: "#202026",
			fg: "#f4f4f5",
			muted: "#9e9ea9",
			accent: "#d4d4d8",
			accentText: "#f4f4f5",
			line: "#2b2b33",
		},
	},
];

const PRESETS_BY_ID = new Map(STARTER_PALETTES.map((preset) => [preset.id, preset]));

export function presetOf(id: string | undefined): ThemePreset | undefined {
	if (id === undefined || id === "" || id === "default") return undefined;
	return PRESETS_BY_ID.get(id);
}

const HEX_6 = /^#[0-9a-f]{6}$/i;
const HEX_3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i;

/** Normalizes `#rgb` / `#rrggbb` to lowercase `#rrggbb`, returning `""` for invalid or empty input. */
export function sanitizeHexColor(raw: string | undefined): string {
	if (raw === undefined) return "";
	const trimmed = raw.trim();
	if (trimmed === "") return "";
	if (HEX_6.test(trimmed)) return trimmed.toLowerCase();
	const short = HEX_3.exec(trimmed);
	if (short !== null) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
	return "";
}

const DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif|avif);base64,[a-z0-9+/=]+$/i;
const UNSAFE_CSS_URL_CHARS = /["'()\\\r\n\0]/;

/**
 * Validates a user wallpaper URL so it can never break out of CSS `url(...)` or execute `javascript:`.
 * Allows only `https://`, `http://`, or strict base64 `data:image/*` payloads.
 */
export function sanitizeWallpaperUrl(raw: string | undefined): string {
	if (raw === undefined) return "";
	const trimmed = raw.trim();
	if (trimmed === "" || trimmed.length > WALLPAPER_MAX_BYTES || UNSAFE_CSS_URL_CHARS.test(trimmed)) return "";
	if (DATA_IMAGE_RE.test(trimmed)) return trimmed;
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.toString();
	} catch {
		return "";
	}
	return "";
}

const ld = (light: string, dark: string) => `light-dark(${light}, ${dark})`;

/** Custom CSS properties derived from a person's `Look` (adaptive preset + optional custom hex overrides). */
export function appearanceVarsOf(look: Look): Readonly<Record<string, string>> {
	const vars: Record<string, string> = {};
	const preset = presetOf(look.preset);
	if (preset !== undefined) {
		const { light: l, dark: d } = preset;
		const primary = ld(l.accent, d.accent);
		const accentText = ld(l.accentText, d.accentText);
		const line = ld(l.line, d.line);
		vars["--ascend-primary"] = primary;
		vars["--ascend-accent"] = accentText;
		vars["--ascend-side"] = ld(l.side, d.side);
		vars["--ascend-soft"] = ld(
			`color-mix(in oklab, ${l.accent} 13%, ${l.bg})`,
			`color-mix(in oklab, ${d.accent} 18%, ${d.bg})`,
		);
		vars["--ascend-hover"] = ld(
			`color-mix(in oklab, ${l.fg} 6%, transparent)`,
			`color-mix(in oklab, ${d.fg} 8%, transparent)`,
		);
		vars["--ascend-line"] = line;
		vars["--semantic-color-background-canvas"] = ld(l.bg, d.bg);
		vars["--semantic-color-background-surface"] = ld(l.surface, d.surface);
		vars["--semantic-color-background-fill-primary"] = primary;
		vars["--semantic-color-background-fill-primary-hover"] = ld(
			`color-mix(in oklab, ${l.accent} 88%, #000)`,
			`color-mix(in oklab, ${d.accent} 88%, #fff)`,
		);
		vars["--semantic-color-background-fill-primary-active"] = ld(
			`color-mix(in oklab, ${l.accent} 78%, #000)`,
			`color-mix(in oklab, ${d.accent} 78%, #000)`,
		);
		vars["--semantic-color-background-fill-secondary"] = ld(l.fill, d.fill);
		vars["--semantic-color-background-fill-secondary-hover"] = ld(
			`color-mix(in oklab, ${l.fill} 92%, ${l.fg})`,
			`color-mix(in oklab, ${d.fill} 90%, ${d.fg})`,
		);
		vars["--semantic-color-background-fill-secondary-active"] = ld(
			`color-mix(in oklab, ${l.fill} 86%, ${l.fg})`,
			`color-mix(in oklab, ${d.fill} 82%, ${d.fg})`,
		);
		vars["--semantic-color-background-fill-selected"] = primary;
		vars["--semantic-color-border-secondary"] = line;
		vars["--semantic-color-border-information"] = primary;
		vars["--semantic-color-focus-ring"] = primary;
		vars["--semantic-color-focus-halo"] = ld(
			`color-mix(in srgb, ${l.accent} 25%, transparent)`,
			`color-mix(in srgb, ${d.accent} 38%, transparent)`,
		);
		vars["--semantic-color-text-primary"] = ld(l.fg, d.fg);
		vars["--semantic-color-text-secondary"] = ld(l.muted, d.muted);
		vars["--semantic-color-text-link"] = accentText;
		vars["--semantic-color-text-information"] = accentText;
	}

	const accent = sanitizeHexColor(look.accentColor);
	const bg = sanitizeHexColor(look.backgroundColor);
	const fg = sanitizeHexColor(look.foregroundColor);
	if (accent !== "") {
		vars["--ascend-primary"] = accent;
		vars["--ascend-accent"] = accent;
		vars["--ascend-soft"] = `color-mix(in oklab, ${accent} 14%, transparent)`;
		vars["--ascend-hover"] = `color-mix(in oklab, ${accent} 8%, transparent)`;
		vars["--ascend-line"] = `color-mix(in oklab, ${accent} 18%, var(--semantic-color-border-secondary))`;
		vars["--semantic-color-background-fill-primary"] = accent;
		vars["--semantic-color-background-fill-primary-hover"] = `color-mix(in oklab, ${accent} 88%, #000)`;
		vars["--semantic-color-background-fill-primary-active"] = `color-mix(in oklab, ${accent} 78%, #000)`;
		vars["--semantic-color-background-fill-selected"] = accent;
		vars["--semantic-color-border-information"] = accent;
		vars["--semantic-color-focus-ring"] = accent;
		vars["--semantic-color-focus-halo"] = `color-mix(in srgb, ${accent} 28%, transparent)`;
		vars["--semantic-color-text-link"] = accent;
		vars["--semantic-color-text-information"] = accent;
	}
	if (bg !== "") {
		vars["--semantic-color-background-canvas"] = bg;
		vars["--ascend-side"] = `color-mix(in oklab, ${bg} 92%, ${fg || "currentColor"})`;
		vars["--semantic-color-background-surface"] = `color-mix(in oklab, ${bg} 95%, ${fg || "currentColor"})`;
		vars["--semantic-color-background-fill-secondary"] = `color-mix(in oklab, ${bg} 90%, ${fg || "currentColor"})`;
	}
	if (fg !== "") {
		vars["--semantic-color-text-primary"] = fg;
		vars["--semantic-color-text-secondary"] = `color-mix(in oklab, ${fg} 68%, transparent)`;
	}
	return vars;
}

export const MANAGED_APPEARANCE_VARS = [
	"--ascend-primary",
	"--ascend-accent",
	"--ascend-soft",
	"--ascend-hover",
	"--ascend-line",
	"--ascend-side",
	"--semantic-color-background-canvas",
	"--semantic-color-background-surface",
	"--semantic-color-background-fill-primary",
	"--semantic-color-background-fill-primary-hover",
	"--semantic-color-background-fill-primary-active",
	"--semantic-color-background-fill-secondary",
	"--semantic-color-background-fill-secondary-hover",
	"--semantic-color-background-fill-secondary-active",
	"--semantic-color-background-fill-selected",
	"--semantic-color-border-secondary",
	"--semantic-color-border-information",
	"--semantic-color-focus-ring",
	"--semantic-color-focus-halo",
	"--semantic-color-text-link",
	"--semantic-color-text-information",
	"--semantic-color-text-primary",
	"--semantic-color-text-secondary",
] as const;

/** Exports shareable theme fields (excluding huge embedded data-URL wallpapers by default unless small). */
export function exportThemeJson(look: Look): string {
	const url = sanitizeWallpaperUrl(look.wallpaperUrl);
	const payload = {
		preset: PRESETS_BY_ID.has(look.preset ?? "") ? look.preset : "default",
		accentColor: sanitizeHexColor(look.accentColor),
		backgroundColor: sanitizeHexColor(look.backgroundColor),
		foregroundColor: sanitizeHexColor(look.foregroundColor),
		wallpaperUrl: url.startsWith("data:") ? "" : url,
		wallpaperOpacity: look.wallpaperOpacity ?? 18,
		wallpaperBlur: look.wallpaperBlur ?? 4,
		compact: look.compact,
	};
	return JSON.stringify(payload, null, 2);
}

/** Parses and sanitizes imported theme JSON; returns `undefined` if malformed. */
export function parseThemeJson(raw: string): Partial<Look> | undefined {
	try {
		const data = JSON.parse(raw) as Record<string, unknown>;
		if (typeof data !== "object" || data === null) return undefined;
		const presetId = typeof data.preset === "string" && PRESETS_BY_ID.has(data.preset) ? data.preset : undefined;
		const next: Partial<Look> = {
			...(presetId !== undefined ? { preset: presetId } : {}),
			...(typeof data.accentColor === "string" ? { accentColor: sanitizeHexColor(data.accentColor) } : {}),
			...(typeof data.backgroundColor === "string"
				? { backgroundColor: sanitizeHexColor(data.backgroundColor) }
				: {}),
			...(typeof data.foregroundColor === "string"
				? { foregroundColor: sanitizeHexColor(data.foregroundColor) }
				: {}),
			...(typeof data.wallpaperUrl === "string" ? { wallpaperUrl: sanitizeWallpaperUrl(data.wallpaperUrl) } : {}),
			...(typeof data.wallpaperOpacity === "number" && Number.isFinite(data.wallpaperOpacity)
				? { wallpaperOpacity: Math.max(0, Math.min(60, Math.round(data.wallpaperOpacity))) }
				: {}),
			...(typeof data.wallpaperBlur === "number" && Number.isFinite(data.wallpaperBlur)
				? { wallpaperBlur: Math.max(0, Math.min(24, Math.round(data.wallpaperBlur))) }
				: {}),
			...(typeof data.compact === "boolean" ? { compact: data.compact } : {}),
		};
		return next;
	} catch {
		return undefined;
	}
}
