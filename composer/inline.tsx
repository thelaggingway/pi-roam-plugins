// Pi merges this text source into the same @ list as people, files and models.
// Text completions insert text only. A separate, explicit action is intentional:
// typing, pasting or restoring an alias must not silently switch the agent.
import { Composer } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps, TextSourceProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import { useAcpPickerBridge } from "../shared/acp-bridge.ts";
import styles from "./composer.module.css";
import { EffortBoundary, useEfforts } from "./effort-feed.tsx";
import { supported } from "./efforts.ts";
import { presetCompletion, presetDisplay } from "./preset-labels.ts";
import { acpKey, choiceOf, compactionForPreset, isAcp, type Preset, Presets } from "./presets.ts";

export function PresetSource({ where, query, report }: TextSourceProps) {
	const [presets] = usePreference(Presets);
	const models = useSessionModels(where.session ?? where.workspace, where.session ? "own" : "new");
	const rows = models.kind === "ready" ? models.rows : undefined;
	useEffect(() => {
		const items = presets.flatMap((p) => presetCompletion(p, rows ?? [], query));
		report({ query, done: models.kind !== "loading", items });
	}, [query, report, presets, rows, models.kind]);
	return null;
}

export function InlinePreset({ where }: ComposerButtonProps) {
	const [presets] = usePreference(Presets);
	const actions = Composer.useActions();
	const hit = Composer.useValue(
		(value) => {
			const text = Composer.valueToText(value, () => "\uFFFC");
			const match = Array.from(text.matchAll(/(?<!\S)@([a-z0-9][a-z0-9.-]*)(?=\s|$)/gi))
				.reverse()
				.find((m) => presets.some((p) => p.alias === m[1]?.toLowerCase()));
			return match ? { start: match.index, alias: match[1]?.toLowerCase() } : undefined;
		},
		(a, b) => a?.start === b?.start && a?.alias === b?.alias,
	);
	const bridge = useAcpPickerBridge();
	const preset = presets.find((p) => p.alias === hit?.alias);
	if (!hit || !preset) return null;
	const clear = () => {
		const text = Composer.valueToText(actions.getValue(), () => "\uFFFC");
		const start = hit.start;
		const end = start + preset.alias.length + 1;
		if (
			text.slice(start, end).toLowerCase() !== `@${preset.alias}` ||
			(end < text.length && !/\s/.test(text[end] ?? ""))
		)
			return;
		actions.insert("", { at: { start, end: end + (text[end] === " " ? 1 : 0) } });
		actions.focus({ at: "caret" });
	};
	if (isAcp(preset)) {
		const provider = bridge?.providers.find((p) => acpKey(p.providerId) === preset.provider);
		const model = provider?.models.find((m) => m.id === preset.model);
		if (!bridge || !provider || !model || (preset.acpLevel && !model.thoughtLevels?.includes(preset.acpLevel)))
			return <small>ACP preset unavailable here</small>;
		return (
			<button
				className={styles.apply}
				data-inline-apply={preset.alias}
				type="button"
				onClick={() => {
					clear();
					bridge.onPickAcp({
						providerId: provider.providerId,
						providerName: provider.name,
						harness: provider.harness,
						model: model.id,
						modelName: model.name,
						thoughtLevel: preset.acpLevel ?? "",
						thoughtLevels: model.thoughtLevels ?? [],
					});
				}}
			>
				New ACP · @{preset.alias}
			</button>
		);
	}
	return (
		<EffortBoundary>
			{where.session !== undefined && where.conversation !== undefined ? (
				<SessionApply session={where.session} conversation={where.conversation} preset={preset} clear={clear} />
			) : (
				<StartApply where={where} preset={preset} clear={clear} />
			)}
		</EffortBoundary>
	);
}
const NONE = [] as const;
function SessionApply({
	session,
	conversation,
	preset,
	clear,
}: {
	session: SessionId;
	conversation: ConversationKey;
	preset: Preset;
	clear: () => void;
}) {
	const efforts = useEfforts();
	const agent = useSessionAgent(session, NONE);
	const models = useSessionModels(session, "own");
	const configure = agent.kind === "ready" ? agent.held.can.configure : undefined;
	const action = useAction(configure);
	if (models.kind === "loading" || agent.kind === "loading") return null;
	const rows = models.kind === "ready" ? models.rows : [];
	const model = choiceOf(preset, rows);
	if (model && !supported(efforts, rows, model)) return <small>Preset reasoning unavailable — edit in Presets</small>;
	if (!configure || !model) return <small>Preset unavailable here</small>;
	return (
		<>
			<button
				type="button"
				className={styles.apply}
				data-inline-apply={preset.alias}
				disabled={action.pending}
				onClick={async () => {
					const result = await action.run(async (ctx) => {
						await configure.setModel({ conversation, model }, ctx);
						const compaction = compactionForPreset(preset, rows);
						if (compaction) await configure.setCompaction({ conversation, compaction }, ctx);
					});
					if (result.kind === "done") clear();
				}}
			>
				Apply @{preset.alias} · {presetDisplay(preset, rows).name}
			</button>
			<ErrorLine text={action.error} />
		</>
	);
}
function StartApply({
	where,
	preset,
	clear,
}: {
	where: ComposerButtonProps["where"];
	preset: Preset;
	clear: () => void;
}) {
	const bridge = useAcpPickerBridge();
	const efforts = useEfforts();
	const models = useSessionModels(where.workspace, "new");
	const model = models.kind === "ready" ? choiceOf(preset, models.rows) : undefined;
	if (model && models.kind === "ready" && !supported(efforts, models.rows, model))
		return <small>Preset reasoning unavailable — edit in Presets</small>;
	if (!model || !bridge?.nativePicker)
		return models.kind === "loading" ? null : <small>Preset unavailable here</small>;
	return (
		<button
			type="button"
			className={styles.apply}
			data-inline-apply={preset.alias}
			onClick={() => {
				if (bridge.nativePicker?.current) {
					bridge.nativePicker.current(model);
					clear();
				}
			}}
		>
			Apply @{preset.alias} · {presetDisplay(preset, models.kind === "ready" ? models.rows : []).name}
		</button>
	);
}
