import { type Look, parseThemeJson } from "./look.ts";
import { color, mix, openCodeMode, type PaletteModeTokens, palette, record } from "./theme-palette.ts";

export const FORMAT_NAMES = {
	ascend: "Ascend",
	opencode: "OpenCode",
	openchamber: "OpenChamber",
	zed: "Zed",
	omarchy: "Omarchy",
};
type Format = keyof typeof FORMAT_NAMES;
type ImportedTheme = { look: Partial<Look>; format: Format; name?: string };

function imported(format: Format, title: unknown, light: PaletteModeTokens, dark = light): ImportedTheme {
	const name = typeof title === "string" ? title.trim().slice(0, 100) || undefined : undefined;
	return {
		format,
		name,
		look: {
			customTheme: { light, dark },
			customThemeName: name ?? FORMAT_NAMES[format],
			accentColor: "",
			backgroundColor: "",
			foregroundColor: "",
		},
	};
}

function zedMode(theme: Record<string, unknown>) {
	const s = record(theme.style);
	function syntax(key: string) {
		const value = record(s.syntax)[key] ?? s[`syntax.${key}`] ?? s[`syntax.${key}.color`];
		return typeof value === "string" ? value : record(value).color;
	}
	return palette({
		bg: s.background ?? s["editor.background"],
		fg: s.text ?? s["editor.foreground"],
		side: s["panel.background"],
		surface: s["surface.background"],
		fill: s["element.background"],
		line: s.border,
		muted: s["text.muted"],
		accent:
			s["text.accent"] ?? s["icon.accent"] ?? record(Array.isArray(s.players) ? s.players[0] : undefined).cursor,
		positive: s.success ?? s.created,
		negative: s.error ?? s.deleted,
		info: s.info,
		warning: s.warning,
		base: s["editor.foreground"],
		comment: syntax("comment"),
		function: syntax("function") ?? syntax("function.method"),
		keyword: syntax("keyword"),
		number: syntax("number") ?? syntax("constant"),
		punctuation: syntax("punctuation") ?? syntax("operator"),
		string: syntax("string"),
		type: syntax("type"),
		variable: syntax("variable"),
	});
}

function openChamber(colors: unknown) {
	const c = record(colors),
		s = record(c.surface),
		i = record(c.interactive),
		status = record(c.status),
		syntax = record(c.syntax);
	const code = typeof syntax.base === "object" ? record(syntax.base) : syntax;
	const bg = color(s.background);
	const border = color(i.border);
	// OpenChamber frequently specifies a translucent white or black border.
	const line =
		bg && border && typeof i.border === "string" && i.border.length === 9
			? mix(bg, border, Number.parseInt(i.border.slice(-2), 16) / 255)
			: border;
	return palette({
		bg,
		fg: s.foreground,
		muted: s.mutedForeground,
		side: s.muted,
		surface: s.elevated,
		fill: s.subtle,
		line,
		accent: record(c.primary).base ?? i.primary ?? i.accent ?? i.focus ?? i.focusRing,
		positive: status.success,
		negative: status.error,
		warning: status.warning,
		info: status.info,
		base: code.foreground ?? code.base,
		comment: code.comment,
		keyword: code.keyword,
		string: code.string,
		number: code.number,
		function: code.function,
		variable: code.variable,
		type: code.type,
		punctuation: record(syntax.tokens).punctuation ?? code.punctuation ?? code.operator,
	});
}

function omarchy(raw: string) {
	const values: Record<string, string> = {};
	for (const line of raw.split(/\r?\n/)) {
		if (/^\s*(#|$)/.test(line)) continue;
		const match = /^\s*([\w-]+)\s*=\s*(["'])(#[\da-f]{6})\2\s*(?:#.*)?$/i.exec(line);
		if (!match || Object.hasOwn(values, match[1])) return;
		values[match[1]] = match[3];
	}
	const v = values;
	return imported(
		"omarchy",
		undefined,
		palette({
			bg: v.background,
			fg: v.foreground,
			accent: v.accent ?? v.color4 ?? v.cursor,
			side: v.color0,
			surface: v.color0,
			line: v.color8,
			muted: v.color8,
			positive: v.color2,
			negative: v.color1,
			warning: v.color3,
			info: v.color6,
			comment: v.color8,
			keyword: v.color5,
			string: v.color2,
			number: v.color9 ?? v.color3,
			function: v.color4,
			type: v.color6,
			punctuation: v.color7,
			variable: v.color15,
		}),
	);
}

/** Parse a pasted theme atomically. Unknown keys are never used as CSS property names. */
export function importTheme(raw: string): ImportedTheme | undefined {
	try {
		if (!raw.trimStart().startsWith("{")) return omarchy(raw);
		const data = record(JSON.parse(raw));
		const schema = typeof data.$schema === "string" ? data.$schema : "";
		if (Array.isArray(data.themes) || schema.includes("zed.dev/schema/themes")) {
			if (!Array.isArray(data.themes) || !data.themes.length) return;
			const variants = data.themes.map(record);
			const light = variants.find((t) => t.appearance === "light");
			const dark = variants.find((t) => t.appearance === "dark");
			const first = light ?? dark ?? variants[0];
			const mode = zedMode(first);
			return imported(
				"zed",
				light && dark ? (data.name ?? first.name) : (first.name ?? data.name),
				mode,
				dark && light ? zedMode(dark) : mode,
			);
		}
		if (schema.includes("opencode.ai/desktop-theme.json") || ((data.id || data.name) && (data.light || data.dark))) {
			const light = openCodeMode(data.light ?? data.dark);
			return imported("opencode", data.name ?? data.id, light, data.dark ? openCodeMode(data.dark) : light);
		}
		if (data.metadata && data.colors) {
			const meta = record(data.metadata);
			return imported("openchamber", meta.name ?? meta.id, openChamber(data.colors));
		}
		const look = parseThemeJson(raw);
		if (look) return { format: "ascend", look, name: look.customThemeName };
	} catch {
		// A malformed field invalidates the whole import, leaving the active preference intact.
	}
}
