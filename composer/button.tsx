// The presets in a session's composer: one small button, its menu the presets offered here. A press switches the
// conversation's model and thinking at once.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, Menu, navigate, useAction, usePopup } from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute } from "@earendil-works/pi-roam/v1/web/chrome";
import { useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useMemo } from "react";
import styles from "./composer.module.css";
import { EffortBoundary, useEfforts } from "./effort-feed.tsx";
import { supported } from "./efforts.ts";
import { presetDisplay } from "./preset-labels.ts";
import { choiceOf, compactionForPreset, formatPresetCompactAt, Presets } from "./presets.ts";

/** Nothing on a new session's screen, which has no agent to set yet. */
export function PresetButton({ where: { session, conversation }, focus }: ComposerButtonProps) {
	return session === undefined || conversation === undefined ? null : (
		<Button conversation={conversation} focus={focus} session={session} />
	);
}

function Checked({ children }: { children: (efforts: ReturnType<typeof useEfforts>) => ReactNode }) {
	const efforts = useEfforts();
	return children(efforts);
}
const NO_READ = [] as const;

function Button({
	session,
	conversation,
	focus,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly focus: () => void;
}) {
	const [presets] = usePreference(Presets);
	const models = useSessionModels(presets.length === 0 ? undefined : session, "own");
	const agent = useSessionAgent(session, NO_READ);
	const configure = agent.kind === "ready" ? agent.held.can.configure : undefined;
	const action = useAction(configure);
	const popup = usePopup();
	const settings = useModalRouteHref();
	const offered = useMemo(
		() =>
			models.kind !== "ready"
				? []
				: presets.flatMap((preset) => {
						const choice = choiceOf(preset, models.rows);
						return choice === undefined
							? []
							: [
									{
										preset,
										choice,
										name: presetDisplay(preset, models.rows).name,
										compaction: compactionForPreset(preset, models.rows),
									},
								];
					}),
		[presets, models],
	);
	if (configure === undefined || offered.length === 0) return null;
	return (
		<>
			<Menu.Root popup={popup}>
				<Menu.Trigger
					render={
						<button
							aria-label="Presets"
							className={styles.button}
							data-composer-presets=""
							title="Presets: a model and its thinking"
							type="button"
						>
							@
						</button>
					}
				/>
				<Menu.Portal>
					<Menu.Positioner align="start" side="top" sideOffset={6}>
						<Menu.Popup data-composer-menu="">
							<EffortBoundary>
								<Checked>
									{(efforts) =>
										offered.map(({ preset, choice, name, compaction }) => {
											const valid = models.kind === "ready" && supported(efforts, models.rows, choice);
											const compactLabel = formatPresetCompactAt(preset.compactAt);

											return (
												<Menu.Item
													key={preset.alias}
													disabled={!valid}
													onClick={() => {
														if (!valid) return;
														void action.overlap(async (ctx) => {
															await configure.setModel({ conversation, model: choice }, ctx);
															if (compaction !== undefined) {
																await configure.setCompaction({ conversation, compaction }, ctx);
															}
														});
														focus();
													}}
												>
													<span className={styles.item}>
														<b>@{preset.alias}</b>
														<span title={name}>{name}</span>
														<small>
															{valid ? preset.thinking : "Edit unsupported level"}
															{compactLabel ? ` · compact ${compactLabel}` : ""}
														</small>
													</span>
												</Menu.Item>
											);
										})
									}
								</Checked>
							</EffortBoundary>
							<Menu.Separator />
							<Menu.Item onClick={() => navigate(settings(MeModalRoute, ["presets"]))}>
								<span className={styles.item}>Edit presets…</span>
							</Menu.Item>
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
			<ErrorLine text={action.error} />
		</>
	);
}
