// Lightweight Preview side pane for every session (`SessionParts` `sidePart`):
// - Zero server RAM/CPU: uses a sandboxed <iframe> + URL bar + reload + Open-in-new-tab
// - Auto-surfaces live forwarded dev servers from Pi Roam's native `pi.ports` (`PortsKind` + `ForwardsOn`)
//   for the session's current machine so any localhost or InstaBox port opens in 1 click.

import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ForwardsOn, type PortsId, PortsKind } from "@earendil-works/pi-roam/v1/ports";
import { OpenInNewIcon, PublicIcon, RefreshIcon, useHeld, useThings } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo, useState } from "react";
import { usePi } from "../shared/sessions/sessions.ts";
import styles from "./ascend.module.css";
import { normalizePreviewUrl } from "./preview-url.ts";

const FORWARDS_READ = ["forwards"] as const;

export function PreviewSidePane({ session, conversation }: SidePartProps<undefined>) {
	const pi = usePi();
	const loc = useConversationLocation(session, conversation);
	const machine = loc.kind === "ready" ? loc.chosen?.machine : undefined;

	const sessionPorts = useThings(session, { kind: PortsKind });
	const piPorts = useThings(pi, { kind: PortsKind });
	const portSource = useMemo<{ readonly workspace: WorkspaceId; readonly forwards: PortsId } | undefined>(() => {
		if (sessionPorts.kind === "ready" && sessionPorts.rows[0] !== undefined) {
			return { workspace: session, forwards: sessionPorts.rows[0].thing as PortsId };
		}
		if (pi !== PI_WORKSPACE && piPorts.kind === "ready" && piPorts.rows[0] !== undefined) {
			return { workspace: pi, forwards: piPorts.rows[0].thing as PortsId };
		}
		return undefined;
	}, [session, pi, sessionPorts, piPorts]);

	const [draft, setDraft] = useState("");
	const [url, setUrl] = useState<string>();
	const [error, setError] = useState<string>();
	const [reloadSeq, setReloadSeq] = useState(0);
	const [viewport, setViewport] = useState<"full" | "tablet" | "mobile">("full");

	const mixedContentWarn =
		url !== undefined &&
		typeof window !== "undefined" &&
		window.location.protocol === "https:" &&
		url.startsWith("http://");

	const openUrl = (raw: string) => {
		const normalized = normalizePreviewUrl(raw);
		if (normalized === undefined) {
			setError("Enter a valid http:// or https:// address.");
			return;
		}
		setError(undefined);
		setDraft(normalized);
		setUrl(normalized);
		setReloadSeq((n) => n + 1);
	};

	return (
		<div className={styles.previewPane} data-ascend-preview-pane="">
			<form
				className={styles.previewBar}
				onSubmit={(event) => {
					event.preventDefault();
					openUrl(draft);
				}}
			>
				<PublicIcon />
				<input
					aria-label="Preview URL"
					className={styles.previewInput}
					onChange={(event) => setDraft(event.currentTarget.value)}
					placeholder="https://… or localhost:3000"
					type="text"
					value={draft}
				/>
				<div className={styles.previewViewports}>
					{(
						[
							["full", "Full"],
							["tablet", "768"],
							["mobile", "390"],
						] as const
					).map(([id, label]) => (
						<button
							aria-pressed={viewport === id}
							className={styles.previewViewportBtn}
							key={id}
							onClick={() => setViewport(id)}
							title={`${label} viewport`}
							type="button"
						>
							{label}
						</button>
					))}
				</div>
				<button
					aria-label="Reload preview"
					className={styles.icon}
					disabled={url === undefined}
					onClick={() => setReloadSeq((n) => n + 1)}
					title="Reload"
					type="button"
				>
					<RefreshIcon />
				</button>
				<button
					aria-label="Open in new browser tab"
					className={styles.icon}
					disabled={url === undefined}
					onClick={() => {
						if (url !== undefined) window.open(url, "_blank", "noopener,noreferrer");
					}}
					title="Open in new tab"
					type="button"
				>
					<OpenInNewIcon />
				</button>
			</form>

			{portSource !== undefined && machine !== undefined ? (
				<LivePortBar
					activeUrl={url}
					forwards={portSource.forwards}
					machine={machine}
					onPick={openUrl}
					workspace={portSource.workspace}
				/>
			) : null}

			{error ? <p className={styles.previewError}>{error}</p> : null}
			{mixedContentWarn ? (
				<p className={styles.previewError}>
					HTTPS pages block plain http:// iframes. Click a forwarded port chip above (or use an https:// URL) so
					preview loads natively without Chromium.
				</p>
			) : null}

			{url === undefined ? (
				<div className={styles.previewEmpty}>
					<PublicIcon />
					<strong>Lightweight Live Preview</strong>
					<p className={styles.previewNote}>
						Zero-Chromium sandboxed iframe preview. Enter any dev server URL above or pick a forwarded port from
						this session&apos;s machine. Sites that block embedding can be opened in a new tab with the icon at
						top right.
					</p>
				</div>
			) : (
				<div className={styles.previewStage} data-viewport={viewport}>
					<iframe
						className={styles.previewFrame}
						key={`${url}:${reloadSeq}`}
						referrerPolicy="no-referrer"
						sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
						src={url}
						title="Live preview"
					/>
				</div>
			)}
		</div>
	);
}

function LivePortBar({
	workspace,
	forwards,
	machine,
	activeUrl,
	onPick,
}: {
	readonly workspace: WorkspaceId;
	readonly forwards: PortsId;
	readonly machine: MachineId;
	readonly activeUrl: string | undefined;
	readonly onPick: (url: string) => void;
}) {
	const params = useMemo(() => ({ workspace, forwards, machine }), [workspace, forwards, machine]);
	const hold = useHeld(ForwardsOn, params, FORWARDS_READ);
	if (hold.kind !== "ready") return null;
	const live = hold.held.data.forwards.rows
		.map((row) => ({
			id: row.forward,
			port: row.port,
			name: row.name,
			href: row.url ?? row.publicUrl,
		}))
		.filter((row): row is { id: typeof row.id; port: number; name: string; href: string } => row.href !== null);
	if (live.length === 0) return null;
	return (
		<div className={styles.previewPorts} data-ascend-preview-ports="">
			<span>Ports:</span>
			{live.map((item) => (
				<button
					aria-pressed={activeUrl === item.href}
					className={styles.previewPortChip}
					key={item.id}
					onClick={() => onPick(item.href)}
					type="button"
				>
					:{item.port}
					{item.name ? ` · ${item.name}` : ""}
				</button>
			))}
		</div>
	);
}
