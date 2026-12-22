// A session's speed and first token in one chip, its press opening the breakdown in a drawer (Back closes it). Pi's own
// composer shows the context and the cost beside it, so the chip leaves them out. While a response streams its speed is
// estimated from the text so far.

import { Drawer, IconButton } from "@earendil-works/elanor-react";
import { CloseIcon, useSheet } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo } from "react";
import { Breakdown, lastSpeed, liveSpeed, rowsOf, useSessionStats } from "./breakdown.tsx";
import { UNKNOWN } from "./contract.ts";
import { StatsChip, type StatsChipProps } from "./contract.web.ts";
import { duration, money, orDash, percent, speed } from "./format.ts";
import styles from "./stats.module.css";
import { totalsOf } from "./turns.ts";

/** The chip in every session's composer; nothing on a new session's screen. */
export function ComposerChip({ where }: ComposerButtonProps) {
	return where.session === undefined ? null : <StatsChip conversation={where.conversation} session={where.session} />;
}

export function Chip({ session, conversation }: StatsChipProps) {
	const sheet = useSheet();
	const hold = useSessionStats(session);
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	const all = data?.responses.rows;
	const rows = useMemo(() => (all === undefined ? undefined : rowsOf(all, conversation)), [all, conversation]);
	const cost = useMemo(() => (rows === undefined ? 0 : totalsOf(rows).cost), [rows]);
	// A refusal or a failure is the breakdown's to say; the chip only stands where there are figures to open.
	if (rows === undefined) return null;
	const last = rows.at(-1);
	const live = data?.live ?? null;
	const answering = live !== null && (conversation === undefined || live.conversation === conversation);
	const share = last === undefined || last.contextWindow === 0 ? undefined : last.contextTokens / last.contextWindow;
	// The last response's figures stand until the one under way has its own.
	const settled = last === undefined ? undefined : lastSpeed(last);
	const now = (answering ? liveSpeed(live) : undefined) ?? settled;
	const first = answering && live.ttftMs !== UNKNOWN ? live.ttftMs : (last?.ttftMs ?? UNKNOWN);
	return (
		<>
			<button
				aria-haspopup="dialog"
				aria-label={`Stats: context ${orDash(share, percent)}, ${orDash(now, speed)}, ${money(cost)}. Open the breakdown`}
				className={styles.chip}
				data-stats-chip={answering ? "live" : "idle"}
				onClick={() => sheet.open("breakdown")}
				type="button"
			>
				{answering ? <span aria-hidden className={styles.live} /> : null}
				<span>{orDash(now, speed)}</span>
				{first === UNKNOWN ? null : <span className={styles.wide}>first token {duration(first)}</span>}
			</button>
			<Drawer.Root
				onOpenChange={(open) => (open ? undefined : sheet.close())}
				open={sheet.isOpen("breakdown")}
				swipeDirection="right"
			>
				<Drawer.Portal>
					<Drawer.Backdrop />
					<Drawer.Viewport>
						<Drawer.Popup className={styles.drawer} data-stats-drawer="">
							<div className={styles.drawerHead}>
								<Drawer.Title>Context breakdown</Drawer.Title>
								<IconButton aria-label="Close" hierarchy="tertiary" onClick={sheet.close}>
									<CloseIcon />
								</IconButton>
							</div>
							<Breakdown conversation={conversation} session={session} />
						</Drawer.Popup>
					</Drawer.Viewport>
				</Drawer.Portal>
			</Drawer.Root>
		</>
	);
}
