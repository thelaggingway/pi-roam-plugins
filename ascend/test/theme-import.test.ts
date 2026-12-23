import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import {
	appearanceVarsOf,
	DEFAULT_LOOK,
	exportThemeJson,
	LookValue,
	MANAGED_APPEARANCE_VARS,
	presetOf,
	STARTER_PALETTES,
} from "../look.ts";
import { importTheme } from "../theme-import.ts";

it("resolves legacy IDs and emits only registered Pi and Ascend tokens for every preset", () => {
	assert.equal(STARTER_PALETTES[0].id, "default");
	assert.equal(new Set(STARTER_PALETTES.map((p) => p.id)).size, STARTER_PALETTES.length);
	for (const id of "default nord emerald catppuccin rose-pine tokyo everforest amber gruvbox solarized linear mono".split(
		" ",
	))
		assert.equal(presetOf(id)?.id, id);
	const source = (path: string) =>
		readFileSync(new URL(`../../node_modules/@earendil-works/${path}`, import.meta.url), "utf8");
	const css = source("design-tokens/dist/pi/tokens.css");
	const syntax = new Set(source("elanor-code-themes/dist/shiki.js").match(/--semantic-color-text-code[\w-]*/g));
	assert.equal(syntax.size, 9);
	for (const key of MANAGED_APPEARANCE_VARS) if (!key.startsWith("--ascend-")) assert.ok(css.includes(`${key}:`), key);
	for (const { id, light, dark } of STARTER_PALETTES) {
		assert.equal(checkValue(LookValue, { compact: false, customTheme: { light, dark } }), undefined, id);
		const vars = appearanceVarsOf({ ...DEFAULT_LOOK, preset: id });
		assert.deepEqual(Object.keys(vars), MANAGED_APPEARANCE_VARS);
		for (const key of syntax) assert.match(vars[key], /^light-dark\(#[\da-f]{6}, #[\da-f]{6}\)$/);
		for (const status of ["positive", "warning", "negative", "information"]) {
			assert.ok(vars[`--semantic-color-background-fill-ghost-${status}-hover`]);
			for (const role of ["border", "text", "icon", "background-fill-primary", "background-fill-secondary"])
				assert.ok(vars[`--semantic-color-${role}-${status}`]);
		}
	}
	assert.equal(checkValue(LookValue, { compact: true, byProject: true }), undefined);
});

const parse = (value: unknown) => importTheme(JSON.stringify(value));
it("imports native v1 settings and round-trips rich imported themes", () => {
	assert.equal(parse({ preset: "nord", accentColor: "#abc" })?.look.accentColor, "#aabbcc");
	const imported = importTheme('background = "#212121"\nforeground = "#eeeeee"');
	assert.ok(imported);
	const look = { ...DEFAULT_LOOK, ...imported.look };
	const result = importTheme(exportThemeJson(look));
	assert.equal(result?.format, "ascend");
	assert.deepEqual(result?.look.customTheme, look.customTheme);
	assert.equal(result?.look.customThemeName, "Omarchy");
	assert.equal(checkValue(LookValue, JSON.parse(JSON.stringify(look))), undefined);
});

it("maps OpenCode neutral, ink, status and syntax overrides including local references", () => {
	const light = {
		palette: { neutral: "#eeeeee", ink: "#151515", primary: "#003366", success: "#118844" },
		overrides: { "syntax-primitive": "#777733", "syntax-keyword": "var(--v2-purple)" },
		v2Overrides: { "v2-purple": "#aa33ccff" },
	};
	const result = parse({
		$schema: "https://opencode.ai/desktop-theme.json",
		name: "Sea",
		light,
		dark: { palette: { neutral: "#001122", ink: "#eeeeee" } },
	});
	assert.equal(result?.format, "opencode");
	const theme = result?.look.customTheme;
	assert.equal(theme?.light.keyword, "#aa33cc");
	assert.equal(theme?.light.number, "#777733");
	assert.equal(theme?.light.positive, "#118844");
	assert.equal(theme?.dark.bg, "#001122");
	assert.equal(parse({ id: "sea", light, dark: light })?.name, "sea");
});

it("maps OpenChamber nested syntax and translucent borders", () => {
	const result = parse({
		metadata: { name: "Studio", variant: "dark" },
		colors: {
			primary: { base: "#a277ff" },
			surface: { background: "#000000", foreground: "#eeeeee", mutedForeground: "#999999" },
			interactive: { border: "#ffffff0c" },
			status: { error: "#ff6767" },
			syntax: { base: { function: "#82e2ff" }, tokens: { punctuation: "#c9c8ca" } },
		},
	});
	assert.equal(result?.format, "openchamber");
	const mode = result?.look.customTheme?.dark;
	assert.equal(mode?.line, "#0c0c0c");
	assert.equal(mode?.negative, "#ff6767");
	assert.equal(mode?.function, "#82e2ff");
	assert.equal(mode?.punctuation, "#c9c8ca");
	assert.equal(mode?.accent, "#a277ff");
});

it("pairs Zed family variants by appearance and strips alpha from dotted and nested syntax colors", () => {
	const dark = {
		name: "Night",
		appearance: "dark",
		style: {
			background: "#111111ff",
			text: "#eeeeeebb",
			"text.accent": "#1177ff99",
			syntax: { keyword: { color: "#FFAABBff" } },
		},
	};
	const light = {
		appearance: "light",
		style: { background: "#ffffff", text: "#111111", "syntax.keyword": "#11223377" },
	};
	const result = parse({ $schema: "https://zed.dev/schema/themes/v0.2.0.json", name: "Pair", themes: [dark, light] });
	assert.equal(result?.format, "zed");
	assert.equal(result.name, "Pair");
	assert.equal(
		appearanceVarsOf({ ...DEFAULT_LOOK, ...result.look })["--semantic-color-text-code-keyword"],
		"light-dark(#112233, #ffaabb)",
	);
	const single = parse({ themes: [dark] });
	assert.equal(single?.name, "Night");
	assert.equal(single?.look.customTheme?.light.accent, "#1177ff");
	assert.deepEqual(single?.look.customTheme?.light, single?.look.customTheme?.dark);
});

it("maps Omarchy ANSI colors and handles quotes and comments", () => {
	const result = importTheme(`# Theme
background = '#121314'
foreground = "#ffffff" # text
accent = "#557799"
color1 = "#ff0000"
color5 = "#ff00ff"
color15 = "#fafafa"`);
	assert.equal(result?.format, "omarchy");
	const mode = result?.look.customTheme?.dark;
	assert.equal(mode?.accent, "#557799");
	assert.equal(mode?.negative, "#ff0000");
	assert.equal(mode?.keyword, "#ff00ff");
	assert.equal(mode?.variable, "#fafafa");
});

it("rejects malformed imports, injected CSS, unknown slots and forged preference values", () => {
	const evil = "#aabbcc);background:url(https://example.com)";
	const { light, dark } = STARTER_PALETTES[0];
	for (const raw of [
		"",
		"{}",
		"[]",
		"{broken",
		"background = '#abc123'",
		'background = "#000000"\nforeground = "#ffffff"; color:red',
	])
		assert.equal(importTheme(raw), undefined);
	for (const input of [
		{ accentColor: evil },
		{ preset: "default", customTheme: { light, dark: { ...dark, keyword: evil } } },
		{ customTheme: { light, dark: { ...dark, "--unknown": "#ff0000" } } },
		{ themes: [] },
		{ themes: [{ style: { background: "#aabbcc", text: evil } }] },
		{ name: "Bad", dark: { palette: { neutral: "#112233", ink: "#abcdef" }, overrides: { "syntax-comment": evil } } },
		{ metadata: {}, colors: {} },
	])
		assert.equal(parse(input), undefined);
	assert.deepEqual(
		appearanceVarsOf({ ...DEFAULT_LOOK, customTheme: { light, dark: { ...dark, keyword: evil } } }),
		{},
	);
});
