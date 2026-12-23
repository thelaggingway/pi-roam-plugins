import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import {
	appearanceVarsOf,
	DEFAULT_LOOK,
	exportThemeJson,
	LookValue,
	parseThemeJson,
	STARTER_PALETTES,
	sanitizeHexColor,
	sanitizeWallpaperUrl,
	sidebarWidthOf,
} from "../look.ts";

describe("custom appearance", () => {
	it("normalizes 3- and 6-digit hex colors and rejects invalid values", () => {
		assert.equal(sanitizeHexColor("#ABC"), "#aabbcc");
		assert.equal(sanitizeHexColor("  #1651ED  "), "#1651ed");
		assert.equal(sanitizeHexColor("red"), "");
		assert.equal(sanitizeHexColor("expression(alert(1))"), "");
		assert.equal(sanitizeHexColor(""), "");
	});

	it("accepts safe https/http/data-image wallpapers and blocks CSS or script injection", () => {
		assert.equal(sanitizeWallpaperUrl("https://example.com/bg.webp"), "https://example.com/bg.webp");
		assert.equal(sanitizeWallpaperUrl("data:image/png;base64,iVBORw0KGgo="), "data:image/png;base64,iVBORw0KGgo=");
		assert.equal(sanitizeWallpaperUrl("javascript:alert(1)"), "");
		assert.equal(sanitizeWallpaperUrl('https://example.com/a.png");background:red'), "");
		assert.equal(sanitizeWallpaperUrl("data:image/svg+xml;base64,PHN2Zz4="), "");
	});

	it("derives adaptive light-dark() vars for presets and layers custom hex overrides on top", () => {
		assert.deepEqual(appearanceVarsOf(DEFAULT_LOOK), {});
		assert.equal(STARTER_PALETTES.length, 52);
		for (const preset of STARTER_PALETTES) {
			for (const mode of [preset.light, preset.dark]) {
				for (const color of Object.values(mode)) {
					assert.notEqual(sanitizeHexColor(color), "", `${preset.id} invalid color ${color}`);
				}
			}
		}
		const catppuccin = appearanceVarsOf({ ...DEFAULT_LOOK, preset: "catppuccin" });
		assert.match(catppuccin["--semantic-color-background-canvas"] ?? "", /^light-dark\(/);
		assert.match(catppuccin["--ascend-primary"] ?? "", /^light-dark\(/);
		assert.match(catppuccin["--semantic-color-text-primary"] ?? "", /^light-dark\(/);

		const overridden = appearanceVarsOf({
			...DEFAULT_LOOK,
			preset: "catppuccin",
			accentColor: "#1d7a62",
			backgroundColor: "#0c0f16",
			foregroundColor: "#e6ebf5",
		});
		assert.equal(overridden["--ascend-primary"], "#1d7a62");
		assert.equal(overridden["--semantic-color-background-canvas"], "#0c0f16");
		assert.equal(overridden["--semantic-color-text-primary"], "#e6ebf5");
	});

	it("round-trips theme JSON safely including preset and strips data-URL wallpapers on export", () => {
		const raw = exportThemeJson({
			...DEFAULT_LOOK,
			preset: "nord",
			accentColor: "#1d7a62",
			wallpaperUrl: "data:image/png;base64,AAAA",
			wallpaperOpacity: 25,
			wallpaperBlur: 8,
			compact: true,
		});
		const parsed = parseThemeJson(raw);
		assert.ok(parsed !== undefined);
		assert.equal(parsed.preset, "nord");
		assert.equal(parsed.accentColor, "#1d7a62");
		assert.equal(parsed.wallpaperUrl, "");
		assert.equal(parsed.wallpaperOpacity, 25);
		assert.equal(parsed.wallpaperBlur, 8);
		assert.equal(parsed.compact, true);
		assert.equal(parseThemeJson('{"preset":"unknown-id"}')?.preset, undefined);
		assert.equal(parseThemeJson("{not-json"), undefined);
	});
});

it("clamps sidebar widths while preserving room for the main pane", () => {
	assert.equal(sidebarWidthOf(undefined, 1440), 257);
	assert.equal(sidebarWidthOf(100, 1440), 220);
	assert.equal(sidebarWidthOf(550, 1440), 460);
	assert.equal(sidebarWidthOf(460, 1025), 385);
	assert.equal(sidebarWidthOf(325.6, 1200), 326);
});
it("accepts legacy preferences and round-trips only bounded integer widths", () => {
	assert.equal(checkValue(LookValue, { compact: false }), undefined);
	const look = { ...DEFAULT_LOOK, sidebarWidth: 333 };
	const saved = JSON.parse(JSON.stringify(look));
	assert.equal(checkValue(LookValue, saved), undefined);
	assert.equal(saved.sidebarWidth, 333);
	for (const sidebarWidth of [219, 461, 300.1, "320"])
		assert.ok(checkValue(LookValue, { compact: false, sidebarWidth }));
});
