import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useLinks } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useState } from "react";
import { isAcp, Presets } from "../composer/presets.ts";
import type { AcpTranscriptItem, PiPlacement } from "./contract.ts";
import { existingSession } from "./existing.ts";
import { excerpt } from "./operator.ts";
import { incomplete, Placement } from "./placement.tsx";
import type { AcpSessionOperate } from "./session-sheet.tsx";
import styles from "./web.module.css";

export function Handoff({
	operate,
	draft,
	folder,
	rows,
	offline,
	close,
}: {
	operate: AcpSessionOperate;
	draft: string;
	folder: string;
	rows: readonly AcpTranscriptItem[];
	offline: boolean;
	close: () => void;
}) {
	const [all] = usePreference(Presets);
	const presets = all.filter((p) => !isAcp(p));
	const [alias, select] = useState("");
	const target = presets.find((p) => p.alias === alias);
	const [text, edit] = useState(draft);
	const [placement, place] = useState<PiPlacement>();
	const [location, chooseLocation] = useState<string>();
	const [added, mark] = useState(false);
	const [created, setCreated] = useState("");
	const links = useLinks();
	const action = useAction();
	const quote = excerpt(rows);
	const [existing, chooseExisting] = useState(false);
	const [url, setUrl] = useState("");
	const [review, setReview] = useState<Awaited<ReturnType<AcpSessionOperate["reviewExisting"]>>>();
	const [receipt, setReceipt] = useState<"accepted" | "denied" | "unknown">();
	const session = url && existingSession(url, window.location.origin);
	const locked = action.pending || !!created || !!receipt;
	const invalid = !text.trim() || text.length > 20000 || offline || locked;
	function change(value: string) {
		setReview(undefined);
		edit(value);
	}
	async function send() {
		if (!session || invalid) return;
		if (!review) {
			const result = await action.run((ctx) => operate.reviewExisting({ session, text }, ctx));
			if (result.kind === "done" && result.value.session === session) setReview(result.value);
			return;
		}
		if (review.session !== session) return;
		const result = await action.run((ctx) =>
			operate.sendExisting({ session, text, requestId: review.requestId }, ctx),
		);
		setReceipt(result.kind === "done" ? result.value.status : "unknown");
	}
	return (
		<section className={styles.delegates} data-acp-handoff="" aria-label="Send to Pi">
			<div className={styles.row}>
				<button
					className={styles.action}
					type="button"
					aria-pressed={!existing}
					disabled={locked}
					onClick={() => {
						chooseExisting(false);
						setReview(undefined);
					}}
				>
					New private Pi thread
				</button>
				<button
					className={styles.action}
					type="button"
					aria-pressed={existing}
					disabled={locked}
					onClick={() => chooseExisting(true)}
				>
					Existing Pi thread
				</button>
			</div>
			<p>No attachments, ongoing transcript access or automatic reply sharing.</p>
			{existing ? (
				<>
					<label>
						Pi thread URL
						<input
							className={styles.input}
							type="text"
							value={url}
							disabled={locked}
							onChange={(e) => {
								setUrl(e.target.value);
								setReview(undefined);
							}}
						/>
					</label>
					{url && !session && (
						<p>
							Use a main thread link on this Pi ending in /-/session/&lt;id&gt; with no fragment or extra
							parameters.
						</p>
					)}
					{review && (
						<>
							<p>
								<bdi>{review.name}</bdi> · {review.session}
							</p>
							{review.shared ? (
								<strong>Shared thread: others may see this message.</strong>
							) : (
								<strong>Private thread</strong>
							)}
							<p>
								Pi will receive this as your message and may act on it. If busy, it queues as a follow-up. Check
								any quoted ACP text carefully.
							</p>
						</>
					)}
				</>
			) : (
				<>
					{location === undefined && <Placement value={placement} change={place} disabled={locked} />}
					{!placement && (
						<label>
							<input
								type="checkbox"
								checked={location !== undefined}
								disabled={locked}
								onChange={(e) => chooseLocation(e.target.checked ? folder : undefined)}
							/>{" "}
							Work in this folder: {folder}
							{location !== undefined && location !== folder && (
								<strong>Folder changed. Uncheck to review again.</strong>
							)}
						</label>
					)}
					{!presets.length && <p>Save a native Pi model preset in Composer first.</p>}
					<label>
						Pi preset{" "}
						<select disabled={locked} value={alias} onChange={(e) => select(e.target.value)}>
							<option value="">Choose…</option>
							{presets.map((p) => (
								<option key={p.alias} value={p.alias}>
									@{p.alias} · {p.model} · {p.thinking}
								</option>
							))}
						</select>
					</label>
				</>
			)}
			<textarea
				className={styles.input}
				rows={5}
				aria-label="Message to Pi"
				disabled={locked}
				value={text}
				maxLength={20000}
				onChange={(e) => change(e.target.value)}
			/>
			<div className={styles.row}>
				{!created && !receipt && (
					<>
						<button
							type="button"
							className={styles.action}
							disabled={!quote || added || action.pending}
							onClick={() => {
								change([text, quote].filter(Boolean).join("\n\n"));
								mark(true);
							}}
						>
							Include recent text for review
						</button>
						{existing ? (
							<button className={styles.action} type="button" disabled={invalid || !session} onClick={send}>
								{review ? "Send to existing Pi thread" : "Review destination and message"}
							</button>
						) : (
							<button
								className={styles.action}
								type="button"
								disabled={
									!target ||
									invalid ||
									incomplete(placement) ||
									(location !== undefined && location !== folder)
								}
								onClick={async () => {
									if (!target) return;
									const res = await action.run((ctx) =>
										operate.handoff(
											{ target, text, placement, ...(location === folder ? { folder } : {}) },
											ctx,
										),
									);
									if (res.kind === "done") setCreated(res.value);
								}}
							>
								Create and send
							</button>
						)}
					</>
				)}
				{(created || receipt) && (
					<button
						className={styles.action}
						type="button"
						onClick={() =>
							links.open(
								{ kind: "workspace", workspace: (created || review?.session) as WorkspaceId },
								{ kind: "default" },
							)
						}
					>
						Open Pi thread
					</button>
				)}
				<button
					data-acp-close-handoff=""
					type="button"
					className={styles.action}
					disabled={action.pending}
					onClick={close}
				>
					Close
				</button>
			</div>
			{receipt && (
				<output>
					Pi request {review?.requestId}:{" "}
					{receipt === "accepted"
						? "accepted, not proof of execution."
						: receipt === "denied"
							? "denied. Check access and review again."
							: "delivery unknown. Check the thread before sending again."}
				</output>
			)}
			{action.error && !receipt && (
				<output>{action.error} Check existing threads and any selected Fleet resources before retrying.</output>
			)}
		</section>
	);
}
