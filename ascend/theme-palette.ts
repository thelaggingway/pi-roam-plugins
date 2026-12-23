import { checkValue, obj, type Static, str } from "@earendil-works/pi-roam/v1";

// Persist only named palette slots. Neither CSS property names nor expressions come from preferences.
const hex = str({ pattern: "^#[0-9a-fA-F]{6}$" });
const slots = {
	bg: hex,
	side: hex,
	surface: hex,
	fill: hex,
	fg: hex,
	muted: hex,
	accent: hex,
	accentText: hex,
	line: hex,
	positive: hex,
	warning: hex,
	negative: hex,
	info: hex,
	base: hex,
	comment: hex,
	function: hex,
	keyword: hex,
	number: hex,
	punctuation: hex,
	string: hex,
	type: hex,
	variable: hex,
};
const mode = obj(slots);
export const CustomTheme = obj({ light: mode, dark: mode });
export type PaletteModeTokens = Static<typeof mode>;
export type ThemePreset = Static<typeof CustomTheme> & { readonly id: string; readonly label: string };

export function record(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}
export function validTheme(value: unknown): value is Static<typeof CustomTheme> {
	return value !== undefined && checkValue(CustomTheme, value) === undefined;
}

export function mix(bg: string, fg: string, amount: number) {
	return (
		"#" +
		[1, 3, 5]
			.map((i) => {
				const a = Number.parseInt(bg.slice(i, i + 2), 16);
				const b = Number.parseInt(fg.slice(i, i + 2), 16);
				return Math.round(a + (b - a) * amount)
					.toString(16)
					.padStart(2, "0");
			})
			.join("")
	);
}

export function color(value: unknown): string | undefined {
	if (value == null) return;
	if (typeof value === "string" && /^#[\da-f]{6}([\da-f]{2})?$/i.test(value)) return value.slice(0, 7).toLowerCase();
	throw new Error("Invalid theme color");
}

export function palette(values: Partial<Record<keyof PaletteModeTokens, unknown>>): PaletteModeTokens {
	const get = (key: keyof PaletteModeTokens) => color(values[key]);
	const bg = get("bg"),
		fg = get("fg");
	if (!bg || !fg) throw new Error("Missing background or foreground");
	const dark = Number.parseInt(bg.slice(1), 16) < Number.parseInt(fg.slice(1), 16);
	const accent = get("accent") ?? (dark ? "#92b0ff" : "#1651ed");
	const accentText = get("accentText") ?? accent;
	const muted = get("muted") ?? mix(bg, fg, 0.65);
	const positive = get("positive") ?? (dark ? "#56d3a4" : "#08764d");
	const warning = get("warning") ?? (dark ? "#f6b866" : "#97500a");
	const info = get("info") ?? accentText;
	return {
		bg,
		fg,
		accent,
		accentText,
		muted,
		positive,
		warning,
		info,
		negative: get("negative") ?? (dark ? "#ff8989" : "#bc3434"),
		side: get("side") ?? mix(bg, fg, 0.04),
		surface: get("surface") ?? mix(bg, fg, 0.065),
		fill: get("fill") ?? mix(bg, fg, 0.09),
		line: get("line") ?? mix(bg, fg, 0.18),
		base: get("base") ?? fg,
		comment: get("comment") ?? muted,
		function: get("function") ?? accentText,
		keyword: get("keyword") ?? accentText,
		number: get("number") ?? warning,
		punctuation: get("punctuation") ?? muted,
		string: get("string") ?? positive,
		type: get("type") ?? info,
		variable: get("variable") ?? fg,
	};
}

export function openCodeMode(value: unknown) {
	const data = record(value),
		p = record(data.palette),
		o = record(data.overrides);
	function override(key: string) {
		let v = o[key];
		for (let depth = 0; depth < 8; depth++) {
			if (typeof v === "string" && /^var\(--[\w-]+\)$/.test(v)) v = record(data.v2Overrides)[v.slice(6, -1)];
			else return v;
		}
		return v;
	}
	return palette({
		bg: override("background-base") ?? p.neutral ?? p.background,
		fg: override("text-strong") ?? p.ink ?? p.foreground,
		accent: p.primary ?? p.accent,
		accentText: p.interactive ?? p.primary ?? p.accent,
		muted: override("text-weak"),
		surface: override("surface-raised-base"),
		side: override("surface-base"),
		line: override("border-weak-base"),
		positive: p.success,
		negative: p.error,
		warning: p.warning,
		info: p.info,
		base: override("syntax-base"),
		comment: override("syntax-comment"),
		function: override("syntax-function") ?? override("syntax-object"),
		keyword: override("syntax-keyword") ?? p.accent,
		number: override("syntax-number") ?? override("syntax-constant") ?? override("syntax-primitive"),
		punctuation: override("syntax-punctuation") ?? override("syntax-operator"),
		string: override("syntax-string"),
		type: override("syntax-type") ?? override("syntax-primitive"),
		variable: override("syntax-variable") ?? override("syntax-property"),
	});
}
