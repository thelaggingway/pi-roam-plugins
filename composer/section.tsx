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
import { type AcpLaunchPick, AcpPickerBridgeContext } from "../shared/acp-bridge.ts";
import { useAcpProviders } from "../shared/acp-providers.tsx";
import styles from "./composer.module.css";
import { EffortBoundary, useEfforts } from "./effort-feed.tsx";
import { acpEffort, levelsFor, pickEffort, supported } from "./efforts.ts";
import {
	acpKey,
	acpPreset,
	aliasOf,
	choiceOf,
	formatPresetCompactAt,
	freeAlias,
	isAcp,
	PRESETS_MAX,
	type Preset,
	Presets,
	parsePresetCompactAt,
} from "./presets.ts";

const INFO = ["info"] as const;

export function PresetSection() {
	return (
		<EffortBoundary>
			<Settings />
		</EffortBoundary>
	);
}
function Settings() {
	const efforts = useEfforts();
	const root = useWorkspace(PI_WORKSPACE, INFO);
	const models = useSessionModels(root.kind === "ready" ? root.held.data.info.workspace : undefined, "new");
	const rows = models.kind === "ready" ? models.rows : undefined;
	const { providers, watch } = useAcpProviders(root.kind === "ready" ? root.held.data.info.workspace : PI_WORKSPACE);
	const available = providers.filter((p) => p.models.length > 0);
	const [presets, setPresets] = usePreference(Presets);
	const save = useAction();
	// The latest edit wins: each writes the whole list as it shows.
	const write = (next: readonly Preset[]) => void save.overlap((ctx) => setPresets([...next], ctx));
	const change = (at: number, preset: Partial<Preset>) =>
		write(presets.map((one, each) => (each === at ? { ...one, ...preset } : one)));
	const replace = (at: number, next: Preset) => write(presets.map((p, i) => (i === at ? next : p)));
	const first = firstOffered(rows);
	const add = () => {
		const alias = freeAlias("new", presets);
		if (first && rows) {
			const thinking = pickEffort(levelsFor(efforts, rows, first.provider, first.model), first.thinking, false);
			if (thinking) write([...presets, { ...first, thinking, alias }]);
			return;
		}
		const provider = available[0];
		const model = provider?.models[0];
		if (provider && model)
			write([
				...presets,
				acpPreset(alias, provider.providerId, model.id, acpEffort(model.id, model.thoughtLevels ?? [])),
			]);
	};
	return (
		<div className={styles.section} data-composer-section="">
			{watch}
			<p>
				A preset is a model, thinking level, and optional compaction limit under a short name. In a session,{" "}
				<b>@</b> below the message applies it in one click.{" "}
				{providers.length > 0 &&
					"ACP presets work in matching ACP sessions and in Home favorites. ACP manages its own context."}
			</p>
			{providers.some((p) => !p.models.length) && (
				<small>
					Refresh Models in the ACP provider to list models for{" "}
					{providers
						.filter((p) => !p.models.length)
						.map((p) => p.name)
						.join(", ")}
					.
				</small>
			)}
			<ul>
				{presets.map((preset, at) => {
					const choice = rows ? choiceOf(preset, rows) : undefined;
					const provider = available.find((p) => acpKey(p.providerId) === preset.provider);
					const model = provider?.models.find((m) => m.id === preset.model);
					const active: AcpLaunchPick | undefined =
						provider && model
							? {
									providerId: provider.providerId,
									providerName: provider.name,
									harness: provider.harness,
									model: model.id,
									modelName: model.name,
									thoughtLevel: preset.acpLevel ?? "",
									thoughtLevels: model.thoughtLevels ?? [],
								}
							: undefined;
					return (
						<li data-composer-preset={preset.alias} key={preset.alias}>
							<Alias
								onRename={(alias) => change(at, { alias })}
								preset={preset}
								taken={presets.map(({ alias }) => alias)}
							/>
							<span className={styles.model}>
								<AcpPickerBridgeContext.Provider
									value={{
										editingPreset: true,
										providers: available,
										active,
										onClearAcp: () => {},
										onPickAcp: (pick) =>
											replace(at, acpPreset(preset.alias, pick.providerId, pick.model, pick.thoughtLevel)),
									}}
								>
									<ModelPicker
										models={rows ?? (available.length ? [] : undefined)}
										onChange={({ provider, model, thinking }) =>
											replace(at, {
												alias: preset.alias,
												provider,
												model,
												thinking,
												...(preset.compactAt === undefined ? {} : { compactAt: preset.compactAt }),
											})
										}
										value={choice ?? null}
										variant="ghost"
									/>
								</AcpPickerBridgeContext.Provider>
								{isAcp(preset) ? (
									!active ? (
										<small>{preset.model} · ACP unavailable</small>
									) : preset.acpLevel && !active.thoughtLevels.includes(preset.acpLevel) ? (
										<small>Choose an available thinking level</small>
									) : null
								) : rows && choice && !supported(efforts, rows, choice) ? (
									<small>Choose a supported reasoning level</small>
								) : rows !== undefined && !choice ? (
									<small>{preset.model} isn't offered</small>
								) : null}
							</span>
							{isAcp(preset) ? (
								<small>ACP · {preset.acpLevel || "default"}</small>
							) : (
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
							)}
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
					);
				})}
			</ul>
			<Button
				density="compact"
				disabled={(!first && !available.length) || presets.length >= PRESETS_MAX}
				hierarchy="secondary"
				onClick={add}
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
