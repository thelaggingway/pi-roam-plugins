// How Ascend looks to one person, on every device: row density, session grouping, adaptive Light+Dark theme
// presets, and customizable theme colors + wallpaper. Keeps optional legacy fields so older preferences decode cleanly.

import { bool, int, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { ascendPlugin } from "./plugin.ts";
import { CustomTheme, palette, type ThemePreset, validTheme } from "./theme-palette.ts";
import { OPEN_CODE_THEMES } from "./themes-opencode.ts";

export type { PaletteModeTokens, ThemePreset } from "./theme-palette.ts";

export const WALLPAPER_MAX_BYTES = 1_500_000;

export const SIDEBAR_MIN = 220;
export const SIDEBAR_MAX = 460;
export const SIDEBAR_DEFAULT = 257; // Original 256px panel plus its divider.

export function sidebarWidthOf(width: number | undefined, viewport: number): number {
	const requested = width !== undefined && Number.isFinite(width) ? Math.round(width) : SIDEBAR_DEFAULT;
	return Math.max(SIDEBAR_MIN, Math.min(requested, SIDEBAR_MAX, Math.floor(viewport) - 640));
}

export const LookValue = obj({
	compact: bool(),
	sidebarWidth: opt(int({ min: SIDEBAR_MIN, max: SIDEBAR_MAX })),
	customTheme: opt(CustomTheme),
	customThemeName: opt(str({ max: 100 })),
	/** How the sessions are grouped in the sidebar. */
	sections: opt(oneOf("none", "project", "environment", "date", "group")),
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
	sections: "project",
	preset: "", // Reset leaves the shell stylesheet in control.
	accentColor: "",
	backgroundColor: "",
	foregroundColor: "",
	wallpaperUrl: "",
	wallpaperOpacity: 18,
	wallpaperBlur: 4,
};

export const MOBILE_DEFAULTS = {
	header: true,
	tabs: true,
	tasks: true,
	navigation: true,
	adaptive: true,
	reading: true,
	restore: true,
	usage: true,
};
export const MobileLayout = ascendPlugin.preference<typeof MOBILE_DEFAULTS>("mobile-layout", {
	version: 1,
	schema: obj({
		header: bool(),
		tabs: bool(),
		tasks: bool(),
		navigation: bool(),
		adaptive: bool(),
		reading: bool(),
		restore: bool(),
		usage: bool(),
	}),
	default: MOBILE_DEFAULTS,
});

export const ChatDensity = ascendPlugin.preference("chat-density", {
	version: 1,
	schema: oneOf("comfortable", "compact", "dense"),
	default: "compact",
});

export const LookPreference = ascendPlugin.preference<Look>("look", {
	version: 1,
	schema: LookValue,
	default: DEFAULT_LOOK,
});

/**
 * Curated adaptive Light + Dark UI presets. Every preset pairs high-contrast light and dark tokens via native CSS
 * `light-dark(...)` so switching Light, Dark, or System adapts instantaneously with zero flash.
 */
export const STARTER_PALETTES: readonly ThemePreset[] = [
	{
		id: "default",
		label: "Ascend Blue",
		light: palette({
			bg: "#ffffff",
			side: "#f6f8fc",
			surface: "#ffffff",
			fill: "#f1f5fb",
			fg: "#17223a",
			muted: "#566783",
			accent: "#1651ed",
			accentText: "#164ed3",
			line: "#dfe6f2",
		}),
		dark: palette({
			bg: "#0b0f18",
			side: "#0e131e",
			surface: "#141c2b",
			fill: "#151d2c",
			fg: "#e6ebf5",
			muted: "#94a3bd",
			accent: "#3b6cf6",
			accentText: "#92b0ff",
			line: "#212c40",
		}),
	},
	{
		id: "emerald",
		label: "Emerald Pine",
		light: palette({
			bg: "#f9fcfb",
			side: "#eef6f3",
			surface: "#ffffff",
			fill: "#e4f1ec",
			fg: "#142923",
			muted: "#4d6b62",
			accent: "#0f7659",
			accentText: "#0c644b",
			line: "#d4e6df",
		}),
		dark: palette({
			bg: "#0a1311",
			side: "#0e1a17",
			surface: "#142420",
			fill: "#182c27",
			fg: "#e4f2ee",
			muted: "#8fb0a6",
			accent: "#2eb88a",
			accentText: "#5eead4",
			line: "#213a33",
		}),
	},
	{
		id: "amber",
		label: "Warm Paper",
		light: palette({
			bg: "#fcf9f4",
			side: "#f5efe6",
			surface: "#ffffff",
			fill: "#ede4d8",
			fg: "#2b2118",
			muted: "#73604e",
			accent: "#b45309",
			accentText: "#9a4508",
			line: "#e2d6c5",
		}),
		dark: palette({
			bg: "#14110e",
			side: "#1a1612",
			surface: "#221d18",
			fill: "#2a241d",
			fg: "#f0e7dc",
			muted: "#a89886",
			accent: "#d97706",
			accentText: "#fbbf24",
			line: "#383027",
		}),
	},
	{
		id: "linear",
		label: "Linear Indigo",
		light: palette({
			bg: "#fbfbfc",
			side: "#f3f4f7",
			surface: "#ffffff",
			fill: "#eaecf2",
			fg: "#181920",
			muted: "#5f6375",
			accent: "#5e6ad2",
			accentText: "#4d58bf",
			line: "#dfe1ea",
		}),
		dark: palette({
			bg: "#0b0c10",
			side: "#101218",
			surface: "#161822",
			fill: "#1c1f2b",
			fg: "#eef0f7",
			muted: "#8c92a8",
			accent: "#717ce8",
			accentText: "#98a1ff",
			line: "#252938",
		}),
	},
	{
		id: "mono",
		label: "Monochrome",
		light: palette({
			bg: "#ffffff",
			side: "#f5f5f5",
			surface: "#ffffff",
			fill: "#ececec",
			fg: "#18181b",
			muted: "#63636b",
			accent: "#27272a",
			accentText: "#18181b",
			line: "#e0e0e4",
		}),
		dark: palette({
			bg: "#09090b",
			side: "#111114",
			surface: "#18181c",
			fill: "#202026",
			fg: "#f4f4f5",
			muted: "#9e9ea9",
			accent: "#d4d4d8",
			accentText: "#f4f4f5",
			line: "#2b2b33",
		}),
	},
	...OPEN_CODE_THEMES,
];

const PRESETS_BY_ID = new Map(STARTER_PALETTES.map((preset) => [preset.id, preset]));

export function presetOf(id: string | undefined): ThemePreset | undefined {
	if (id === undefined || id === "") return undefined;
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

function presetVars(preset: Static<typeof CustomTheme>): Record<string, string> {
	const vars: Record<string, string> = {};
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

	vars["--semantic-color-focus-ring"] = primary;
	vars["--semantic-color-focus-halo"] = ld(
		`color-mix(in srgb, ${l.accent} 25%, transparent)`,
		`color-mix(in srgb, ${d.accent} 38%, transparent)`,
	);
	vars["--semantic-color-text-primary"] = ld(l.fg, d.fg);
	vars["--semantic-color-text-secondary"] = ld(l.muted, d.muted);
	vars["--semantic-color-text-link"] = accentText;

	for (const key of ["primary", "edge"]) vars[`--semantic-color-border-${key}`] = line;
	for (const key of ["primary", "secondary", "link"]) {
		vars[`--semantic-color-icon-${key}`] = vars[`--semantic-color-text-${key}`];
	}
	for (const key of ["text", "icon"]) {
		vars[`--semantic-color-${key}-on-secondary-fill`] = ld(l.fg, d.fg);
		vars[`--semantic-color-${key}-on-primary-fill`] = ld(onFill(l.accent), onFill(d.accent));
	}
	vars["--semantic-color-icon-on-selected-fill"] = vars["--semantic-color-text-on-primary-fill"];
	for (const slot of ["positive", "negative", "warning", "info"] as const) {
		const status = slot === "info" ? "information" : slot;
		const value = ld(l[slot], d[slot]);
		for (const role of ["text", "icon", "border", "text-on-secondary-fill", "icon-on-secondary-fill"]) {
			vars[`--semantic-color-${role}-${status}`] = value;
		}
		if (slot !== "info") vars[`--semantic-color-focus-ring-${status}`] = value;
		for (const [kind, amounts] of Object.entries({
			primary: [100, 90, 80],
			secondary: [14, 20, 26],
			ghost: [0, 8, 14],
		})) {
			for (const [i, suffix] of ["", "-hover", "-active"].entries()) {
				const amount = amounts[i];
				// Ghost fills are transparent at rest. Pi only defines hover and active for warning.
				if (amount === 0) continue;
				vars[`--semantic-color-background-fill-${kind}-${status}${suffix}`] =
					amount === 100
						? value
						: `color-mix(in oklab, ${value} ${amount}%, ${kind === "primary" ? "var(--semantic-color-text-primary)" : "transparent"})`;
			}
		}
	}
	vars["--ascend-live"] = ld(l.positive, d.positive);
	vars["--ascend-wait"] = ld(l.warning, d.warning);
	for (const key of [
		"base",
		"comment",
		"function",
		"keyword",
		"number",
		"punctuation",
		"string",
		"type",
		"variable",
	] as const) {
		vars[`--semantic-color-text-code${key === "base" ? "" : `-${key}`}`] = ld(l[key], d[key]);
	}
	return vars;
}

// Choose a contrasting label for light accents and dark accents alike.
function onFill(hex: string) {
	const [r, g, b] = [1, 3, 5]
		.map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
		.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#000000" : "#ffffff";
}

// The allowlist comes exclusively from built-in slots, never from imported keys.
export const MANAGED_APPEARANCE_VARS = Object.freeze(Object.keys(presetVars(STARTER_PALETTES[0])));

export function appearanceVarsOf(look: Look): Readonly<Record<string, string>> {
	const preset = validTheme(look.customTheme) ? look.customTheme : presetOf(look.preset);
	const vars: Record<string, string> = preset ? presetVars(preset) : {};
	const accent = sanitizeHexColor(look.accentColor);
	const bg = sanitizeHexColor(look.backgroundColor);
	const fg = sanitizeHexColor(look.foregroundColor);
	if (accent !== "") {
		vars["--semantic-color-icon-link"] = accent;
		for (const key of ["icon-on-primary-fill", "text-on-primary-fill", "icon-on-selected-fill"])
			vars[`--semantic-color-${key}`] = onFill(accent);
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
		vars["--semantic-color-icon-primary"] = fg;
		vars["--semantic-color-icon-secondary"] = `color-mix(in oklab, ${fg} 68%, transparent)`;
		vars["--semantic-color-text-primary"] = fg;
		vars["--semantic-color-text-secondary"] = `color-mix(in oklab, ${fg} 68%, transparent)`;
	}
	return vars;
}

/** Exports shareable theme fields (excluding huge embedded data-URL wallpapers by default unless small). */
export function exportThemeJson(look: Look): string {
	const url = sanitizeWallpaperUrl(look.wallpaperUrl);
	const payload = {
		...(validTheme(look.customTheme)
			? { customTheme: look.customTheme, customThemeName: look.customThemeName?.slice(0, 100) }
			: {}),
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
		if (data.customTheme !== undefined && !validTheme(data.customTheme)) return;
		for (const key of ["accentColor", "backgroundColor", "foregroundColor"]) {
			const value = data[key];
			if (value !== undefined && (typeof value !== "string" || (value !== "" && !sanitizeHexColor(value)))) return;
		}
		if (
			data.wallpaperUrl !== undefined &&
			(typeof data.wallpaperUrl !== "string" ||
				(data.wallpaperUrl !== "" && !sanitizeWallpaperUrl(data.wallpaperUrl)))
		)
			return;
		const next: Partial<Look> = {
			...(validTheme(data.customTheme)
				? {
						customTheme: data.customTheme,
						customThemeName:
							typeof data.customThemeName === "string" ? data.customThemeName.slice(0, 100) : "Custom",
					}
				: {}),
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
		return Object.keys(next).length ? next : undefined;
	} catch {
		return undefined;
	}
}
