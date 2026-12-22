// How Ascend looks to one person, on every device: row density, session grouping, and customizable theme
// colors + wallpaper. Keeps optional legacy fields so older persisted preferences validate cleanly on upgrade.

import { bool, int, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { ascendPlugin } from "./plugin.ts";

export const WALLPAPER_MAX_BYTES = 1_500_000;

export const LookValue = obj({
	compact: bool(),
	/** How the sessions are grouped in the sidebar. */
	sections: opt(oneOf("none", "project", "group")),
	/** Optional user-chosen theme colors (`#rrggbb`, empty string = built-in light/dark default). */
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

export type ThemePreset = {
	readonly id: string;
	readonly label: string;
	readonly accentColor: string;
	readonly backgroundColor: string;
	readonly foregroundColor: string;
};

/** Lightweight starting palettes that simply populate the user's editable color fields. */
export const STARTER_PALETTES: readonly ThemePreset[] = [
	{ id: "default", label: "Default", accentColor: "", backgroundColor: "", foregroundColor: "" },
	{ id: "emerald", label: "Emerald", accentColor: "#1d7a62", backgroundColor: "", foregroundColor: "" },
	{ id: "amber", label: "Warm Ink", accentColor: "#b45309", backgroundColor: "", foregroundColor: "" },
	{
		id: "obsidian",
		label: "Obsidian",
		accentColor: "#7c6cf6",
		backgroundColor: "#0c0f16",
		foregroundColor: "#e6ebf5",
	},
	{ id: "paper", label: "Paper", accentColor: "#2558d4", backgroundColor: "#f9f7f2", foregroundColor: "#1c2434" },
];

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

/** Custom CSS properties derived from a person's `Look` (empty entries mean remove/use built-in default). */
export function appearanceVarsOf(look: Look): Readonly<Record<string, string>> {
	const accent = sanitizeHexColor(look.accentColor);
	const bg = sanitizeHexColor(look.backgroundColor);
	const fg = sanitizeHexColor(look.foregroundColor);
	const vars: Record<string, string> = {};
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
	"--semantic-color-background-fill-selected",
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
		const next: Partial<Look> = {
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
