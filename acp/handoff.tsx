import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useLinks } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useState } from "react";
import { isAcp, Presets } from "../composer/presets.ts";
import type { AcpTranscriptItem } from "./contract.ts";
import { excerpt } from "./operator.ts";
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
	const [location, chooseLocation] = useState<string>();
	const [added, mark] = useState(false);
	const [created, setCreated] = useState("");
	const links = useLinks();
	const action = useAction();
	const quote = excerpt(rows);
	return (
		<section className={styles.delegates} data-acp-handoff="" aria-label="Start private Pi thread">
			<strong>Start private Pi thread</strong>
			<p>
				Review the message below. No attachments, ongoing transcript access or automatic reply sharing. Uses scratch
				unless selected below.
			</p>
			<label>
				<input
					type="checkbox"
					checked={location === folder}
					disabled={action.pending || !!created}
					onChange={(e) => chooseLocation(e.target.checked ? folder : undefined)}
				/>{" "}
				Work in this folder: {folder}
			</label>
			{!presets.length && <p>Save a native Pi model preset in Composer first.</p>}
			<label>
				Pi preset{" "}
				<select disabled={action.pending || !!created} value={alias} onChange={(e) => select(e.target.value)}>
					<option value="">Choose…</option>
					{presets.map((p) => (
						<option key={p.alias} value={p.alias}>
							@{p.alias} · {p.model} · {p.thinking}
						</option>
					))}
				</select>
			</label>
			<textarea
				className={styles.input}
				rows={5}
				aria-label="Message to Pi"
				disabled={action.pending || !!created}
				value={text}
				maxLength={20000}
				onChange={(e) => edit(e.target.value)}
			/>
			<div className={styles.row}>
				{!created && (
					<>
						<button
							type="button"
							className={styles.action}
							disabled={!quote || added || action.pending}
							onClick={() => {
								edit([text, quote].filter(Boolean).join("\n\n"));
								mark(true);
							}}
						>
							Include recent text for review
						</button>
						<button
							className={styles.action}
							type="button"
							disabled={!target || !text.trim() || text.length > 20000 || offline || action.pending}
							onClick={async () => {
								if (!target) return;
								const res = await action.run((ctx) =>
									operate.handoff({ target, text, ...(location === folder ? { folder } : {}) }, ctx),
								);
								if (res.kind === "done") setCreated(res.value);
							}}
						>
							Create and send
						</button>
					</>
				)}
				{created && (
					<button
						className={styles.action}
						type="button"
						onClick={() =>
							links.open({ kind: "workspace", workspace: created as WorkspaceId }, { kind: "default" })
						}
					>
						Open Pi thread
					</button>
				)}
				<button type="button" className={styles.action} disabled={action.pending} onClick={close}>
					Close
				</button>
			</div>
			{action.error && <output>{action.error} Check existing threads before retrying.</output>}
		</section>
	);
}
