// Global default compaction settings section (`preferenceSection` under Settings -> Compaction).
// Backed by Pi Roam's native `HarnessSettings.compaction`; overridden per thread or per `@preset`.

import { Button } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { parseCompactAtInput } from "./compaction.ts";
import { CompactionDefaults, type GlobalCompaction } from "./contract.ts";
import { tokens } from "./format.ts";
import styles from "./stats.module.css";

const READ_DEFAULTS = ["value", "canConfigure"] as const;
const EMPTY_PARAMS = {} as const;

export function CompactionDefaultsSection() {
	const hold = useHeld(CompactionDefaults, EMPTY_PARAMS, READ_DEFAULTS);
	const saved = hold.kind === "ready" ? hold.held.data.value : undefined;
	const canConfigure = hold.kind === "ready" && hold.held.data.canConfigure;
	const setMethod = hold.kind === "ready" && canConfigure ? hold.held.plain.set : undefined;
	const action = useAction();

	const [enabled, setEnabled] = useState(true);
	const [reserveDraft, setReserveDraft] = useState("");
	const [keepDraft, setKeepDraft] = useState("");
	const [notice, setNotice] = useState<string>();

	useEffect(() => {
		if (saved === undefined) return;
		if (saved === null) {
			setEnabled(true);
			setReserveDraft("");
			setKeepDraft("");
		} else {
			setEnabled(saved.enabled);
			setReserveDraft(saved.reserveTokens > 0 ? String(saved.reserveTokens) : "");
			setKeepDraft(saved.keepRecentTokens > 0 ? String(saved.keepRecentTokens) : "");
		}
	}, [saved]);

	const save = async () => {
		if (setMethod === undefined) return;
		setNotice(undefined);
		const reserveTrim = reserveDraft.trim();
		const keepTrim = keepDraft.trim();
		const reserveTokens = reserveTrim === "" ? 0 : (parseCompactAtInput(reserveTrim) ?? -1);
		const keepRecentTokens = keepTrim === "" ? 0 : (parseCompactAtInput(keepTrim) ?? -1);
		if (reserveTokens < 0 || keepRecentTokens < 0) {
			setNotice("Use values like 16k, 200k, or 600k (min 4k), or leave blank for Pi's default.");
			return;
		}
		const value: GlobalCompaction = { enabled, reserveTokens, keepRecentTokens };
		const res = await action.run((ctx) => setMethod({ value }, ctx));
		if (res.kind === "done") setNotice("Global default compaction saved.");
	};

	const reset = async () => {
		if (setMethod === undefined) return;
		setNotice(undefined);
		const res = await action.run((ctx) => setMethod({ value: null }, ctx));
		if (res.kind === "done") setNotice("Reset to Pi's built-in compaction defaults.");
	};

	return (
		<div className={styles.root} data-stats-compaction-defaults="">
			<p className={styles.note}>
				Default compaction policy for every session on this Pi unless overridden per thread (via the composer
				radial) or by a <b>@preset</b>.
			</p>
			<div className={styles.compactDefaultsCard}>
				<label className={styles.defaultsRow}>
					<input
						checked={enabled}
						disabled={setMethod === undefined}
						onChange={(e) => setEnabled(e.currentTarget.checked)}
						type="checkbox"
					/>
					<span>Enable automatic compaction by default</span>
				</label>
				<label className={styles.defaultsField}>
					<span>Reserve tokens (subtracted from each model&apos;s window before compacting)</span>
					<input
						className={styles.compactInput}
						disabled={setMethod === undefined || !enabled}
						onChange={(e) => setReserveDraft(e.currentTarget.value)}
						placeholder="Pi default (~16k) — e.g. 600k compacts a 1M model at 400K"
						type="text"
						value={reserveDraft}
					/>
				</label>
				<label className={styles.defaultsField}>
					<span>Keep recent tokens (optional)</span>
					<input
						className={styles.compactInput}
						disabled={setMethod === undefined || !enabled}
						onChange={(e) => setKeepDraft(e.currentTarget.value)}
						placeholder="Pi default — e.g. 20k"
						type="text"
						value={keepDraft}
					/>
				</label>
				{saved ? (
					<p className={styles.note}>
						Active global default:{" "}
						{saved.enabled
							? `Auto-compact ON · reserve ${saved.reserveTokens > 0 ? tokens(saved.reserveTokens) : "Pi default"}${saved.keepRecentTokens > 0 ? ` · keep recent ${tokens(saved.keepRecentTokens)}` : ""}`
							: "Auto-compact OFF"}
					</p>
				) : (
					<p className={styles.note}>Active global default: Pi built-in defaults.</p>
				)}
				{setMethod !== undefined ? (
					<div className={styles.defaultsBtns}>
						<Button disabled={action.pending} onClick={() => void save()}>
							Save default
						</Button>
						<Button
							disabled={action.pending || saved === null}
							hierarchy="secondary"
							onClick={() => void reset()}
						>
							Reset to Pi default
						</Button>
					</div>
				) : (
					<p className={styles.note}>Only the Pi owner can change global default compaction.</p>
				)}
				{notice ? <p className={styles.ctxNotice}>{notice}</p> : null}
				<ErrorLine text={action.error ?? (hold.kind === "failed" ? hold.error : undefined)} />
			</div>
		</div>
	);
}
