// Clean, single-purpose Home: greeting + live working/waiting line + unified composer (supporting both
// native Pi sessions via `StartComposer` and Architecture-C ACP launches via the Model Picker's ACP tabs).
// Feed is the single triage queue; Home never duplicates the session list.

import { Button } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, SmartToyIcon, useAction, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { StartComposer } from "@earendil-works/pi-roam/v1/web/coding";
import { useMemo, useState } from "react";
import { AcpSessionKind } from "../acp/contract.ts";
import { type AcpLaunchPick, type AcpPickerBridge, AcpPickerBridgeContext } from "../shared/acp-bridge.ts";
import { acpHarnessLabel, acpStatusToState } from "./acp-sessions.tsx";
import styles from "./ascend.module.css";
import { type Look, sanitizeWallpaperUrl } from "./look.ts";
import { acpSpot, sessionSpot } from "./route.ts";
import type { Shell } from "./shell.tsx";
import { isAway } from "./tree.ts";

export function Wallpaper({ look }: { readonly look: Look }) {
	const url = sanitizeWallpaperUrl(look.wallpaperUrl);
	if (url === "") return null;
	const opacity = (look.wallpaperOpacity ?? 18) / 100;
	const blur = look.wallpaperBlur ?? 4;
	return (
		<div
			aria-hidden="true"
			className={styles.wallpaper}
			style={{
				backgroundImage: `url("${url}")`,
				opacity,
				filter: blur > 0 ? `blur(${blur}px)` : undefined,
			}}
		/>
	);
}

export function Home({ shell }: { readonly shell: Shell }) {
	const { sessions, acpSessions, acpProviders, look, go, pi, triage, views } = shell;
	const rows = sessions.rows.filter((session) => !isAway(session, triage.of.get(session.id), Date.now()));
	const waiting =
		rows.filter(({ state }) => state === "waiting" || state === "failed").length +
		acpSessions.filter(({ status }) => {
			const s = acpStatusToState(status);
			return s === "waiting" || s === "failed";
		}).length;
	const working =
		rows.filter(({ state }) => state === "working").length +
		acpSessions.filter(({ status }) => status === "running").length;
	const hasFeed = views.some((v) => v.id === "feed");
	const [acpPick, setAcpPick] = useState<AcpLaunchPick>();

	const bridge = useMemo<AcpPickerBridge>(
		() => ({
			providers: acpProviders,
			active: acpPick,
			onPickAcp: (pick) => setAcpPick(pick),
			onClearAcp: () => setAcpPick(undefined),
		}),
		[acpProviders, acpPick],
	);

	return (
		<div className={styles.home} data-ascend-home="">
			<Wallpaper look={look} />
			<div className={styles.homePage}>
				<div className={styles.hero}>
					<header>
						<h2>What should we build?</h2>
						<p>
							{greeting()}. {working === 0 ? "Nothing running" : `${working} working`}
							{waiting > 0 ? (
								<>
									{" · "}
									{hasFeed ? (
										<button
											className={styles.inlineLink}
											onClick={() => go({ view: "feed", piece: [] })}
											type="button"
										>
											{waiting} need you in Feed
										</button>
									) : (
										`${waiting} need you`
									)}
								</>
							) : null}
							.
						</p>
					</header>
					<AcpPickerBridgeContext.Provider value={bridge}>
						<div className={styles.composer}>
							{acpPick !== undefined ? (
								<AcpStartComposer
									onBack={() => setAcpPick(undefined)}
									onPickChange={setAcpPick}
									onStarted={(thing, workspace) => go(acpSpot(thing, workspace))}
									pi={pi}
									pick={acpPick}
								/>
							) : pi === PI_WORKSPACE ? null : (
								<StartComposer key={pi} onStarted={(session) => go(sessionSpot(session))} place={pi} />
							)}
						</div>
					</AcpPickerBridgeContext.Provider>
				</div>
			</div>
		</div>
	);
}

const NO_READ = [] as const;

/**
 * Architecture-C ACP launch composer shown on Home when the user picks an Antigravity or Mistral Vibe tab
 * in the Model Picker: creates a genuine `yash.acp.session` thing and opens it inside Ascend.
 */
export function AcpStartComposer({
	pi,
	pick,
	onPickChange,
	onBack,
	onStarted,
}: {
	readonly pi: WorkspaceId;
	readonly pick: AcpLaunchPick;
	readonly onPickChange: (next: AcpLaunchPick) => void;
	readonly onBack: () => void;
	readonly onStarted: (thing: import("@earendil-works/pi-roam/v1").ThingId, workspace: WorkspaceId) => void;
}) {
	const root = useWorkspace(pi, NO_READ);
	const make = root.kind === "ready" ? root.held.can.make : undefined;
	const action = useAction();
	const [folder, setFolder] = useState("/home");
	const [prompt, setPrompt] = useState("");

	const launch = async () => {
		if (make === undefined || folder.trim() === "") return;
		const title =
			prompt.trim() === ""
				? `${pick.providerName} · ${pick.modelName || acpHarnessLabel(pick.harness)}`
				: prompt.trim().slice(0, 64);
		const result = await action.run((ctx) =>
			make.makeThing(
				{
					kind: AcpSessionKind.name,
					name: title,
					input: {
						providerId: pick.providerId,
						folder: folder.trim(),
						...(pick.model !== "" ? { model: pick.model } : {}),
						...(pick.thoughtLevel !== "" ? { thoughtLevel: pick.thoughtLevel } : {}),
					},
				},
				ctx,
			),
		);
		if (result.kind === "done") {
			onStarted(result.value.thing, pi);
		}
	};

	return (
		<form
			className={styles.acpComposer}
			data-ascend-acp-composer=""
			onSubmit={(event) => {
				event.preventDefault();
				void launch();
			}}
		>
			<div className={styles.acpComposerHead}>
				<span className={styles.acpChip}>
					<SmartToyIcon />
					<b>{pick.providerName}</b>
					{pick.modelName !== "" ? <span>{pick.modelName}</span> : null}
				</span>
				{pick.thoughtLevels.length > 0 ? (
					<div className={styles.acpThoughtBar}>
						{pick.thoughtLevels.map((level) => (
							<button
								aria-pressed={pick.thoughtLevel === level}
								key={level}
								onClick={() => onPickChange({ ...pick, thoughtLevel: level })}
								type="button"
							>
								{level}
							</button>
						))}
					</div>
				) : null}
				<button className={styles.acpSwitchBack} onClick={onBack} type="button">
					Switch to Pi models
				</button>
			</div>
			<textarea
				aria-label="Session title or first note"
				className={styles.acpTextarea}
				onChange={(event) => setPrompt(event.currentTarget.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
						event.preventDefault();
						void launch();
					}
				}}
				placeholder={`Start an ACP session with ${pick.providerName} (optional title)…`}
				rows={3}
				value={prompt}
			/>
			<div className={styles.acpComposerFoot}>
				<label className={styles.acpFolderField}>
					<span>Folder</span>
					<input
						onChange={(event) => setFolder(event.currentTarget.value)}
						placeholder="/path/to/repo"
						required
						type="text"
						value={folder}
					/>
				</label>
				<Button
					density="compact"
					disabled={make === undefined || folder.trim() === ""}
					pending={action.pending}
					type="submit"
				>
					Start ACP session
				</Button>
			</div>
			<ErrorLine text={action.error} />
		</form>
	);
}

function greeting(): string {
	const hour = new Date().getHours();
	return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}
