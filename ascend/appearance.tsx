// Ascend Appearance settings: theme mode, density, customizable foreground/background/accent colors,
// custom wallpaper (URL or uploaded image with opacity & blur), and JSON theme export/import.

import { Button, Input, SegmentedControl } from "@earendil-works/elanor-react";
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
import { ErrorLine, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { Theme } from "@earendil-works/pi-roam/v1/web/chrome";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import styles from "./ascend.module.css";
import {
	ChatDensity,
	DEFAULT_LOOK,
	exportThemeJson,
	type Look,
	LookPreference,
	MOBILE_DEFAULTS,
	MobileLayout,
	SIDEBAR_DEFAULT,
	STARTER_PALETTES,
	sanitizeHexColor,
	sanitizeWallpaperUrl,
	WALLPAPER_MAX_BYTES,
} from "./look.ts";

import { FORMAT_NAMES, importTheme } from "./theme-import.ts";

const CURRENT = ["current"] as const;
export function Appearance() {
	// usePreference shows defaults before it can save. Don't let an early edit overwrite saved preferences.
	const holds = [
		useHeld(MyPreferences, { key: ChatDensity.name }, CURRENT),
		useHeld(MyPreferences, { key: LookPreference.name }, CURRENT),
		useHeld(MyPreferences, { key: MobileLayout.name }, CURRENT),
		useHeld(MyPreferences, { key: Theme.name }, CURRENT),
	];
	const failed = holds.find((h) => h.kind === "failed");
	if (failed) return <ErrorLine text={failed.error} />;
	if (holds.some((h) => h.kind !== "ready")) return <p>Loading appearance…</p>;
	return <AppearanceEditor />;
}
function AppearanceEditor() {
	const [mobile, setMobile] = usePreference(MobileLayout);
	const layoutAction = useAction();
	const layout = (value: typeof MOBILE_DEFAULTS) => void layoutAction.overlap((ctx) => setMobile(value, ctx));
	const [density, setDensity] = usePreference(ChatDensity);
	const densityAction = useAction();
	const changeDensity = (next: string | undefined) => {
		if (next === "compact" || next === "comfortable" || next === "dense")
			void densityAction.overlap((ctx) => setDensity(next, ctx));
	};
	const [look, setLook] = usePreference(LookPreference);
	const [theme, setTheme] = usePreference(Theme);
	const save = useAction();
	const themeAction = useAction();
	const fileInput = useRef<HTMLInputElement>(null);
	const [urlDraft, setUrlDraft] = useState(() =>
		look.wallpaperUrl?.startsWith("data:") ? "" : (look.wallpaperUrl ?? ""),
	);
	const [notice, setNotice] = useState<string>();
	const [query, setQuery] = useState("");
	const search = query.trim().toLowerCase();
	const presets = STARTER_PALETTES.filter((p) => p.label.toLowerCase().includes(search) || p.id.includes(search));
	const [importOpen, setImportOpen] = useState(false);
	const [importText, setImportText] = useState("");

	const update = (change: Partial<Look>) => {
		setNotice(undefined);
		const next = { ...look, ...change };
		if (change.preset !== undefined && !change.customTheme) {
			delete next.customTheme;
			delete next.customThemeName;
		}
		void save.overlap((ctx) => setLook(next, ctx));
	};

	const onUpload = (event: ChangeEvent<HTMLInputElement>) => {
		const file = event.currentTarget.files?.[0];
		event.currentTarget.value = "";
		if (file === undefined) return;
		if (!file.type.startsWith("image/")) {
			setNotice("Pick an image file (PNG, JPEG, WebP, GIF, or AVIF).");
			return;
		}
		if (file.size > 1_000_000) {
			setNotice("Image must be 1 MB or smaller so it syncs cleanly across devices.");
			return;
		}
		const reader = new FileReader();
		reader.onload = () => {
			const result = typeof reader.result === "string" ? reader.result : "";
			const safe = sanitizeWallpaperUrl(result);
			if (safe === "" || safe.length > WALLPAPER_MAX_BYTES) {
				setNotice("Unsupported image format or size.");
				return;
			}
			setUrlDraft("");
			update({ wallpaperUrl: safe });
		};
		reader.readAsDataURL(file);
	};

	const applyWallpaperUrl = () => {
		const trimmed = urlDraft.trim();
		if (trimmed === "") {
			update({ wallpaperUrl: "" });
			return;
		}
		const safe = sanitizeWallpaperUrl(trimmed);
		if (safe === "") {
			setNotice("Enter a valid https:// or http:// image URL.");
			return;
		}
		update({ wallpaperUrl: safe });
	};

	const hasWallpaper = sanitizeWallpaperUrl(look.wallpaperUrl) !== "";
	const opacity = look.wallpaperOpacity ?? 18;
	const blur = look.wallpaperBlur ?? 4;

	return (
		<div className={styles.appearance} data-ascend-appearance="">
			<div className={styles.setting}>
				Theme
				<SegmentedControl.Root
					aria-label="Theme"
					density="compact"
					onValueChange={([next]) => {
						if (next === "light" || next === "dark" || next === "system")
							void themeAction.overlap((ctx) => setTheme(next, ctx));
					}}
					value={[theme]}
				>
					<SegmentedControl.Item value="light">Light</SegmentedControl.Item>
					<SegmentedControl.Item value="dark">Dark</SegmentedControl.Item>
					<SegmentedControl.Item value="system">System</SegmentedControl.Item>
				</SegmentedControl.Root>
			</div>

			<div className={styles.setting}>
				Session rows
				<SegmentedControl.Root
					aria-label="Session rows"
					density="compact"
					onValueChange={([next]) => next !== undefined && update({ compact: next === "compact" })}
					value={[look.compact ? "compact" : "comfortable"]}
				>
					<SegmentedControl.Item value="comfortable">Comfortable</SegmentedControl.Item>
					<SegmentedControl.Item value="compact">Compact</SegmentedControl.Item>
				</SegmentedControl.Root>
			</div>

			<div className={styles.setting}>
				Chat text &amp; spacing
				<SegmentedControl.Root
					aria-label="Chat text and spacing"
					density="compact"
					value={[density]}
					onValueChange={([next]) => changeDensity(next)}
				>
					<SegmentedControl.Item value="dense">Dense · 13</SegmentedControl.Item>
					<SegmentedControl.Item value="compact">Compact · 14</SegmentedControl.Item>
					<SegmentedControl.Item value="comfortable">Roomy · 16</SegmentedControl.Item>
				</SegmentedControl.Root>
			</div>
			<ErrorLine text={densityAction.error} />
			<hr />
			<h2>Mobile layout</h2>
			<p className={styles.quietLine}>Tap the thread title to reveal the full controls and completed tasks.</p>
			{(
				[
					["header", "Compact session header"],
					["tabs", "Hide the single Chat tab"],
					["tasks", "Hide completed tasks after 5 seconds"],
					["navigation", "Hide bottom navigation in sessions"],
					["adaptive", "Single-line empty composer"],
					["reading", "Hide idle composer while reading history"],
					["restore", "Restore composer at latest message"],
					["usage", "Show model and usage bar"],
				] as const
			).map(([key, label]) => (
				<label key={key} className={styles.setting}>
					{label}
					<input
						type="checkbox"
						checked={mobile[key]}
						onChange={(event) => layout({ ...mobile, [key]: event.target.checked })}
					/>
				</label>
			))}
			<ErrorLine text={layoutAction.error} />
			<Button type="button" density="compact" hierarchy="secondary" onClick={() => layout(MOBILE_DEFAULTS)}>
				Reset mobile layout
			</Button>
			<hr />

			<h2>Theme presets</h2>
			<p className={styles.quietLine}>
				Each preset pairs tuned Light and Dark palettes automatically — switch Light, Dark, or System anytime.
			</p>
			{look.customTheme ? (
				<div className={styles.setting}>
					<span className={styles.paletteLabel}>Imported · {look.customThemeName || "Custom"}</span>
					<Button
						density="compact"
						hierarchy="secondary"
						onClick={() => update({ preset: look.preset ?? "" })}
						type="button"
					>
						Clear imported theme
					</Button>
				</div>
			) : null}
			<Input
				aria-label="Search theme presets"
				placeholder={`Search ${STARTER_PALETTES.length} themes`}
				value={query}
				onChange={(event) => setQuery(event.currentTarget.value)}
			/>
			{!presets.length ? <p className={styles.quietLine}>No matching themes.</p> : null}
			<div className={styles.palettes}>
				{presets.map((preset) => {
					const activePreset = look.preset || "default";
					const hasCustomColors =
						(look.accentColor ?? "") !== "" ||
						(look.backgroundColor ?? "") !== "" ||
						(look.foregroundColor ?? "") !== "";
					const active = activePreset === preset.id && !hasCustomColors && !look.customTheme;
					return (
						<button
							aria-pressed={active}
							className={styles.paletteButton}
							data-ascend-palette={preset.id}
							key={preset.id}
							onClick={() =>
								update({
									preset: preset.id,
									accentColor: "",
									backgroundColor: "",
									foregroundColor: "",
								})
							}
							type="button"
						>
							<span aria-hidden="true" className={styles.paletteDual}>
								<span style={{ background: preset.light.bg }}>
									<i style={{ background: preset.light.accent }} />
								</span>
								<span style={{ background: preset.dark.bg }}>
									<i style={{ background: preset.dark.accent }} />
								</span>
							</span>
							<span className={styles.paletteLabel}>{preset.label}</span>
						</button>
					);
				})}
			</div>

			<h2>Custom color overrides</h2>
			<p className={styles.quietLine}>
				Optional overrides on top of the active preset. Leave blank to follow Light/Dark.
			</p>
			<div className={styles.colorGrid}>
				<ColorField
					fallback="#1651ed"
					label="Accent"
					onChange={(accentColor) => update({ accentColor })}
					value={look.accentColor ?? ""}
				/>
				<ColorField
					fallback="#0b0f18"
					label="Background"
					onChange={(backgroundColor) => update({ backgroundColor })}
					value={look.backgroundColor ?? ""}
				/>
				<ColorField
					fallback="#e6ebf5"
					label="Foreground"
					onChange={(foregroundColor) => update({ foregroundColor })}
					value={look.foregroundColor ?? ""}
				/>
			</div>

			<hr />

			<h2>Wallpaper</h2>
			<div className={styles.wallpaperControls}>
				<div className={styles.wallpaperUrlRow}>
					<Input
						aria-label="Wallpaper image URL"
						onChange={(event) => setUrlDraft(event.currentTarget.value)}
						onKeyDown={(event) => event.key === "Enter" && applyWallpaperUrl()}
						placeholder="https://… image URL"
						value={urlDraft}
					/>
					<Button density="compact" hierarchy="secondary" onClick={applyWallpaperUrl} type="button">
						Apply URL
					</Button>
				</div>
				<div className={styles.wallpaperActions}>
					<input accept="image/*" hidden onChange={onUpload} ref={fileInput} type="file" />
					<Button density="compact" hierarchy="secondary" onClick={() => fileInput.current?.click()} type="button">
						Upload image
					</Button>
					{hasWallpaper ? (
						<Button
							density="compact"
							hierarchy="tertiary"
							onClick={() => {
								setUrlDraft("");
								update({ wallpaperUrl: "" });
							}}
							type="button"
						>
							Clear wallpaper
						</Button>
					) : null}
				</div>
				{hasWallpaper ? (
					<div className={styles.sliders}>
						<label>
							<span>Opacity ({opacity}%)</span>
							<input
								max={60}
								min={0}
								onChange={(event) => update({ wallpaperOpacity: Number(event.currentTarget.value) })}
								type="range"
								value={opacity}
							/>
						</label>
						<label>
							<span>Blur ({blur}px)</span>
							<input
								max={24}
								min={0}
								onChange={(event) => update({ wallpaperBlur: Number(event.currentTarget.value) })}
								type="range"
								value={blur}
							/>
						</label>
					</div>
				) : null}
			</div>

			<hr />

			<h2>Share or reset theme</h2>
			<div className={styles.wallpaperActions}>
				<Button
					density="compact"
					hierarchy="secondary"
					onClick={() => {
						void navigator.clipboard?.writeText(exportThemeJson(look));
						setNotice("Copied theme JSON to clipboard.");
					}}
					type="button"
				>
					Copy theme JSON
				</Button>
				<Button
					density="compact"
					hierarchy="secondary"
					onClick={() => setImportOpen((open) => !open)}
					type="button"
				>
					Import theme
				</Button>
				<Button
					density="compact"
					hierarchy="tertiary"
					onClick={() => {
						setQuery("");
						setUrlDraft("");
						changeDensity("compact");
						layout(MOBILE_DEFAULTS);
						update({
							preset: DEFAULT_LOOK.preset,
							sidebarWidth: SIDEBAR_DEFAULT,
							accentColor: DEFAULT_LOOK.accentColor,
							backgroundColor: DEFAULT_LOOK.backgroundColor,
							foregroundColor: DEFAULT_LOOK.foregroundColor,
							wallpaperUrl: DEFAULT_LOOK.wallpaperUrl,
							wallpaperOpacity: DEFAULT_LOOK.wallpaperOpacity,
							wallpaperBlur: DEFAULT_LOOK.wallpaperBlur,
							compact: DEFAULT_LOOK.compact,
						});
						setNotice("Reset appearance to defaults.");
					}}
					type="button"
				>
					Reset all
				</Button>
			</div>

			{importOpen ? (
				<div className={styles.importBox}>
					<textarea
						aria-label="Paste Ascend, OpenCode, OpenChamber, Zed JSON, or Omarchy colors.toml"
						onChange={(event) => setImportText(event.currentTarget.value)}
						placeholder="Paste Ascend, OpenCode, OpenChamber, Zed JSON, or Omarchy colors.toml"
						rows={4}
						value={importText}
					/>
					<Button
						density="compact"
						hierarchy="primary"
						onClick={() => {
							const parsed = importTheme(importText);
							if (parsed === undefined) {
								setNotice("Unrecognized theme or invalid colors.");
								return;
							}
							if (parsed.look.wallpaperUrl !== undefined)
								setUrlDraft(parsed.look.wallpaperUrl.startsWith("data:") ? "" : parsed.look.wallpaperUrl);
							update(parsed.look);
							setImportOpen(false);
							setImportText("");
							setNotice(`Imported ${FORMAT_NAMES[parsed.format]} theme${parsed.name ? `: ${parsed.name}` : ""}`);
						}}
						type="button"
					>
						Apply imported theme
					</Button>
				</div>
			) : null}

			{notice === undefined ? null : <p className={styles.quietLine}>{notice}</p>}
			<ErrorLine text={save.error ?? themeAction.error} />
		</div>
	);
}

function ColorField({
	label,
	value,
	fallback,
	onChange,
}: {
	readonly label: string;
	readonly value: string;
	readonly fallback: string;
	readonly onChange: (next: string) => void;
}) {
	const [draft, setDraft] = useState(value);
	useEffect(() => {
		setDraft(value);
	}, [value]);
	const clean = sanitizeHexColor(value);
	const commit = (raw: string) => {
		const trimmed = raw.trim();
		if (trimmed === "") {
			setDraft("");
			onChange("");
			return;
		}
		const hex = sanitizeHexColor(trimmed);
		if (hex !== "") {
			setDraft(hex);
			onChange(hex);
		} else {
			setDraft(value);
		}
	};
	return (
		<div className={styles.colorField}>
			<span>{label}</span>
			<input
				aria-label={`${label} color picker`}
				className={styles.colorSwatch}
				onChange={(event) => {
					setDraft(event.currentTarget.value);
					onChange(event.currentTarget.value);
				}}
				type="color"
				value={clean || fallback}
			/>
			<Input
				aria-label={`${label} hex`}
				onBlur={() => commit(draft)}
				onChange={(event) => setDraft(event.currentTarget.value)}
				onKeyDown={(event) => event.key === "Enter" && commit(draft)}
				placeholder="Default"
				value={draft}
			/>
			{clean === "" ? null : (
				<button
					aria-label={`Reset ${label}`}
					className={styles.resetColor}
					onClick={() => {
						setDraft("");
						onChange("");
					}}
					type="button"
				>
					×
				</button>
			)}
		</div>
	);
}
