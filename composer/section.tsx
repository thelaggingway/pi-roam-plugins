// The presets as a section of the person's own settings: each a name, a model with its thinking, its place in the list.

import { Button, IconButton, Input } from "@earendil-works/elanor-react";
import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import {
	ArrowDownwardIcon,
	ArrowUpwardIcon,
	DeleteIcon,
	ErrorLine,
	useAction,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { firstOffered, ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import styles from "./composer.module.css";
import {
	aliasOf,
	choiceOf,
	formatPresetCompactAt,
	freeAlias,
	PRESETS_MAX,
	type Preset,
	Presets,
	parsePresetCompactAt,
} from "./presets.ts";

const INFO = ["info"] as const;

export function PresetSection() {
	const root = useWorkspace(PI_WORKSPACE, INFO);
	const models = useSessionModels(root.kind === "ready" ? root.held.data.info.workspace : undefined, "new");
	const rows = models.kind === "ready" ? models.rows : undefined;
	const [presets, setPresets] = usePreference(Presets);
	const save = useAction();
	// The latest edit wins: each writes the whole list as it shows.
	const write = (next: readonly Preset[]) => void save.overlap((ctx) => setPresets([...next], ctx));
	const change = (at: number, preset: Partial<Preset>) =>
		write(presets.map((one, each) => (each === at ? { ...one, ...preset } : one)));
	const first = firstOffered(rows);
	return (
		<div className={styles.section} data-composer-section="">
			<p>
				A preset is a model, thinking level, and optional compaction limit under a short name. In a session,{" "}
				<b>@</b> below the message applies it in one click.
			</p>
			<ul>
				{presets.map((preset, at) => (
					<li data-composer-preset={preset.alias} key={preset.alias}>
						<Alias
							onRename={(alias) => change(at, { alias })}
							preset={preset}
							taken={presets.map(({ alias }) => alias)}
						/>
						<span className={styles.model}>
							<ModelPicker
								models={rows}
								onChange={({ provider, model, thinking }) => change(at, { provider, model, thinking })}
								value={rows === undefined ? null : (choiceOf(preset, rows) ?? null)}
								variant="ghost"
							/>
							{rows !== undefined && choiceOf(preset, rows) === undefined ? (
								<small>{preset.model} isn't offered</small>
							) : null}
						</span>
						<CompactLimit
							alias={preset.alias}
							compactAt={preset.compactAt}
							onChange={(compactAt) => {
								const next = { ...preset };
								if (compactAt === undefined) delete next.compactAt;
								else next.compactAt = compactAt;
								write(presets.map((one, each) => (each === at ? next : one)));
							}}
						/>
						<IconButton
							aria-label={`Move @${preset.alias} up`}
							density="compact"
							disabled={at === 0}
							hierarchy="tertiary"
							onClick={() => write(moved(presets, at, -1))}
						>
							<ArrowUpwardIcon />
						</IconButton>
						<IconButton
							aria-label={`Move @${preset.alias} down`}
							density="compact"
							disabled={at === presets.length - 1}
							hierarchy="tertiary"
							onClick={() => write(moved(presets, at, 1))}
						>
							<ArrowDownwardIcon />
						</IconButton>
						<IconButton
							aria-label={`Remove @${preset.alias}`}
							density="compact"
							hierarchy="tertiary"
							onClick={() => write(presets.filter((one) => one !== preset))}
						>
							<DeleteIcon />
						</IconButton>
					</li>
				))}
			</ul>
			<Button
				density="compact"
				disabled={first === null || first === undefined || presets.length >= PRESETS_MAX}
				hierarchy="secondary"
				onClick={() => first && write([...presets, { ...first, alias: freeAlias("new", presets) }])}
			>
				Add preset
			</Button>
			<ErrorLine text={save.error ?? (models.kind === "failed" ? models.error : undefined)} />
		</div>
	);
}

function moved(presets: readonly Preset[], at: number, by: 1 | -1): Preset[] {
	const next = [...presets];
	next.splice(at + by, 0, ...next.splice(at, 1));
	return next;
}

function Alias({
	preset: { alias },
	taken,
	onRename,
}: {
	readonly preset: Preset;
	readonly taken: readonly string[];
	readonly onRename: (alias: string) => void;
}) {
	const [draft, setDraft] = useState(alias);
	const done = () => {
		const next = aliasOf(draft);
		if (next === alias || next === "" || taken.includes(next)) return setDraft(alias);
		onRename(next);
	};
	return (
		<Input
			aria-label={`Name of @${alias}`}
			onBlur={done}
			onChange={(event) => setDraft(event.currentTarget.value)}
			onKeyDown={(event) => event.key === "Enter" && done()}
			value={draft}
		/>
	);
}

function CompactLimit({
	alias,
	compactAt,
	onChange,
}: {
	readonly alias: string;
	readonly compactAt: number | undefined;
	readonly onChange: (compactAt: number | undefined) => void;
}) {
	const formatted = formatPresetCompactAt(compactAt);
	const [draft, setDraft] = useState(formatted);
	const done = () => {
		const parsed = parsePresetCompactAt(draft);
		if (parsed === "invalid") {
			setDraft(formatted);
			return;
		}
		if (parsed === compactAt) {
			setDraft(formatPresetCompactAt(parsed));
			return;
		}
		onChange(parsed);
		setDraft(formatPresetCompactAt(parsed));
	};
	return (
		<Input
			aria-label={`Compact limit for @${alias}`}
			onBlur={done}
			onChange={(event) => setDraft(event.currentTarget.value)}
			onKeyDown={(event) => event.key === "Enter" && done()}
			placeholder="Compact (e.g. 256k)"
			title="Optional auto-compact limit (e.g. 256k, 400k, off, or blank for default)"
			value={draft}
		/>
	);
}
