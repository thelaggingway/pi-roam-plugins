// Coding app rail integration for `yash.acp`:
// - `AcpSessionsRailSection` (`CodingRailSections`, `slot: "body"`): lists ACP sessions alongside Pi sessions.
// - `AcpSessionRowMark` / `AcpSessionRowLine` (`CodingRailRows`): live status indicator and model/harness badge.

import { SideNavigation } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { type RailModel, type RailRow, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { type AcpSessionId, AcpSessionKind } from "./contract.ts";
import styles from "./web.module.css";

const SESSION_READ = ["session"] as const;

/** Body rail section rendering ACP sessions in the rail's root workspace using `RailRowView`. */
export function AcpSessionsRailSection({ root, model }: { readonly root: WorkspaceId; readonly model: RailModel }) {
	const sessions = useThings(root, { kind: AcpSessionKind });
	if (sessions.kind !== "ready" || sessions.rows.length === 0) return null;

	return (
		<SideNavigation.List data-acp-rail-section={root}>
			{sessions.rows.map((row) => {
				const railRow: RailRow = {
					kind: "thing",
					workspace: root,
					thing: row.thing,
					thingKind: row.kind,
					name: row.name,
					from: row.from,
					letIn: true,
					shares: row.shares,
					places: row.places,
					fixed: row.fixed,
					kept: row.kept !== null,
					hidden: row.hidden,
					path: [root],
				};
				return (
					<SideNavigation.Item data-acp-rail-row={row.thing} key={row.thing}>
						<RailRowView model={model} row={railRow} />
					</SideNavigation.Item>
				);
			})}
		</SideNavigation.List>
	);
}

/** Status dot for an `AcpSessionKind` row in the Coding rail. */
export function AcpSessionRowMark({ row }: { readonly row: RailRow }) {
	if (row.kind !== "thing") return null;
	return <AcpSessionDot thing={row.thing as AcpSessionId} workspace={row.workspace} />;
}

function AcpSessionDot({ workspace, thing }: { readonly workspace: WorkspaceId; readonly thing: AcpSessionId }) {
	const hold = useThing(AcpSessionKind, workspace, thing, SESSION_READ);
	if (hold.kind !== "ready") return null;
	const status = hold.held.data.session.status;
	const dotClass =
		status === "running"
			? `${styles.railDot} ${styles.railDotRunning}`
			: status === "waiting_permission" || status === "waiting_elicitation"
				? `${styles.railDot} ${styles.railDotWaiting}`
				: status === "error"
					? `${styles.railDot} ${styles.railDotError}`
					: `${styles.railDot} ${styles.railDotIdle}`;
	return <span aria-label={status} className={dotClass} data-acp-row-mark={status} role="img" title={status} />;
}

/** Compact harness/model label at the end of an `AcpSessionKind` rail row. */
export function AcpSessionRowLine({ row }: { readonly row: RailRow }) {
	if (row.kind !== "thing") return null;
	return <AcpSessionLineLabel thing={row.thing as AcpSessionId} workspace={row.workspace} />;
}

function AcpSessionLineLabel({ workspace, thing }: { readonly workspace: WorkspaceId; readonly thing: AcpSessionId }) {
	const hold = useThing(AcpSessionKind, workspace, thing, SESSION_READ);
	if (hold.kind !== "ready") return null;
	const { model, harness } = hold.held.data.session;
	return <span className={styles.muted}>{model || harness}</span>;
}
