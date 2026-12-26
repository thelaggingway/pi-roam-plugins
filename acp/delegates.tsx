import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useLinks } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useRef, useState } from "react";
import { isAcp, type Preset, Presets } from "../composer/presets.ts";
import type { PiPlacement } from "./contract.ts";
import type { DelegationInfo } from "./orchestration.ts";
import { incomplete, Placement } from "./placement.tsx";
import type { AcpSessionOperate } from "./session-sheet.tsx";
import styles from "./web.module.css";
export function Delegates({
	operate,
	offline,
	running,
	folder,
}: {
	operate: AcpSessionOperate;
	offline: boolean;
	running: boolean;
	folder: string;
}) {
	const [presets] = usePreference(Presets);
	const [info, setInfo] = useState<DelegationInfo>();
	const [revision, refresh] = useState(0);
	const [error, setError] = useState("");
	const [placements, setPlacements] = useState<Record<string, PiPlacement | undefined>>({});
	const [reviews, setReviews] = useState<Record<string, { name: string; shared: boolean; requestId: string }>>({});
	const [reviewError, setReviewError] = useState("");
	const action = useAction();
	const reader = useAction();
	const links = useLinks();
	const seen = useRef(new Set<string>());
	const latest = useRef({ operate, reader });
	useEffect(() => {
		latest.current = { operate, reader };
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: revision refreshes the list immediately after a decision.
	useEffect(() => {
		if (offline) return;
		let gone = false;
		let timer: ReturnType<typeof setTimeout>;
		async function update() {
			const { operate, reader } = latest.current;
			const result = await reader.overlap((ctx) => operate.proposals({}, ctx));
			if (gone) return;
			if (result.kind === "done") {
				setInfo(result.value);
				setError("");
			} else {
				setInfo(undefined);
				setError(result.error);
			}
			if (running && (result.kind !== "done" || result.value.active)) timer = setTimeout(update, 1200);
		}
		void update();
		return () => {
			gone = true;
			clearTimeout(timer);
		};
	}, [offline, running, revision]);
	async function decide(id: string, allow: boolean, target?: Preset) {
		if (seen.current.has(id)) return;
		seen.current.add(id);
		setReviewError("");
		const promise = action.overlap((ctx) =>
			operate.decide(
				{
					id,
					allow,
					target,
					placement: allow && target && !isAcp(target) ? placements[id] : undefined,
					requestId: reviews[id]?.requestId,
				},
				ctx,
			),
		);
		refresh((n) => n + 1);
		const result = await promise;
		seen.current.delete(id);
		if (result.kind === "failed") setReviewError(result.error);
		refresh((n) => n + 1);
	}
	if (!info?.active && !info?.children.length && !error && !reviewError) return null;
	return (
		<div className={styles.delegates} data-acp-team="">
			{info?.active && (
				<div className={styles.row}>
					<strong>Delegation on · this turn</strong>
					<button className={styles.action} type="button" disabled={offline} onClick={() => decide("", false)}>
						Revoke
					</button>
				</div>
			)}
			{info?.pending.map((p) => {
				const child = info.children.find((c) => c.handle === p.child);
				const preset = presets.find((x) => x.alias === p.preset);
				const launching = p.action === "launch";
				const existing = p.action === "existing";
				const review = reviews[p.id];
				return (
					<div className={styles.approvalBar} key={p.id} data-acp-proposal={p.action}>
						<strong>
							{p.action} · {launching ? p.name : child?.name}
						</strong>
						{existing ? (
							<>
								<span>Pi thread · {p.child} · follow-up if busy</span>
								{review ? (
									<strong>
										{review.name} · {review.shared ? "Shared or visibility uncertain" : "Private"}
									</strong>
								) : (
									<button
										className={styles.action}
										type="button"
										disabled={offline || action.pending}
										onClick={async () => {
											const r = await action.run((ctx) =>
												operate.reviewExisting({ session: p.child, text: p.text }, ctx),
											);
											if (r.kind === "done") setReviews((prev) => ({ ...prev, [p.id]: r.value }));
											else if (r.kind === "failed") setReviewError(r.error);
										}}
									>
										Review destination
									</button>
								)}
							</>
						) : launching ? (
							<span>
								@{p.preset} ·{" "}
								{preset
									? `${preset.model} · ${isAcp(preset) ? `ACP in ${folder}` : "Private Pi session"}`
									: "Unknown preset"}
							</span>
						) : (
							<span>
								@{child?.preset} · {child?.id}
							</span>
						)}
						{launching && preset && !isAcp(preset) && (
							<Placement
								disabled={offline || seen.current.has(p.id)}
								value={placements[p.id]}
								change={(value) => setPlacements((prev) => ({ ...prev, [p.id]: value }))}
							/>
						)}
						{p.text && <pre className={styles.diffBlock}>{p.text}</pre>}
						{p.action === "read" && <span>Send status and the latest final reply back to this ACP agent?</span>}
						<div className={styles.row}>
							<button
								className={styles.action}
								disabled={
									offline ||
									seen.current.has(p.id) ||
									(existing
										? !review
										: launching
											? !preset || (!isAcp(preset) && incomplete(placements[p.id]))
											: !child)
								}
								type="button"
								onClick={() => decide(p.id, true, launching ? preset : undefined)}
							>
								Approve once
							</button>
							<button
								className={styles.action}
								type="button"
								disabled={offline || seen.current.has(p.id)}
								onClick={() => decide(p.id, false)}
							>
								Deny
							</button>
						</div>
					</div>
				);
			})}
			{!!info?.children.length && (
				<details>
					<summary>Delegated threads · {info.children.length}</summary>
					{info.children.map((c) => (
						<button
							className={styles.action}
							type="button"
							key={c.handle}
							onClick={() =>
								links.open(
									c.kind === "pi"
										? { kind: "workspace", workspace: c.id as WorkspaceId }
										: { kind: "thing", workspace: c.workspace as WorkspaceId, thing: c.id as ThingId },
									{ kind: "default" },
								)
							}
						>
							{c.name} · @{c.preset}
							{c.busy ? " · Sending" : ""}
						</button>
					))}
				</details>
			)}
			{(error || reviewError) && <output>{error || reviewError}</output>}
		</div>
	);
}
