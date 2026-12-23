// On-demand Host Resource Monitor popover button for Ascend's footer:
// Shows one compact icon button across every view; polls CPU / Memory / Disk ONLY while the popover is open.
// Gracefully hides itself when the `stats` plugin is off or the viewer is not the owner.

import { MonitoringIcon, Popover, useAction, useHeld, usePopup } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { HostResources, type HostSnapshot } from "../stats/contract.ts";
import { formatBytes } from "../stats/format.ts";
import styles from "./ascend.module.css";

const NO_READ = [] as const;
const POLL_MS = 2_500;

export function HostResourcesButton() {
	const params = useMemo(() => ({}), []);
	const hold = useHeld(HostResources, params, NO_READ);
	const popup = usePopup();
	if (hold.kind !== "ready") return null;
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				aria-label="Host resources (CPU, memory, disk)"
				className={styles.hostTrigger}
				data-ascend-host-trigger=""
				title="Host resources (CPU, Memory, Disk)"
			>
				<MonitoringIcon />
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="end" side="top" sideOffset={8}>
					<Popover.Popup aria-label="Host resources" className={styles.hostPopover} data-ascend-host-popover="">
						<HostResourcesBody open={popup.open} sample={hold.held.plain.sample} />
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function HostResourcesBody({
	open,
	sample,
}: {
	readonly open: boolean;
	readonly sample: (args: Record<string, never>, ctx: never) => Promise<HostSnapshot>;
}) {
	const action = useAction();
	const [snap, setSnap] = useState<HostSnapshot>();

	const poll = useEffectEvent(async () => {
		if (typeof document !== "undefined" && document.hidden) return;
		const res = await action.overlap((ctx) => sample({}, ctx as never));
		if (res.kind === "done") setSnap(res.value);
	});

	useEffect(() => {
		if (!open) return;
		void poll();
		const timer = setInterval(() => void poll(), POLL_MS);
		return () => clearInterval(timer);
	}, [open]);

	if (snap === undefined) {
		return <p className={styles.hostLoading}>Reading host metrics…</p>;
	}

	const cpuShare = Math.min(1, Math.max(0, snap.cpuPercent / 100));
	const memShare = snap.memTotalBytes > 0 ? Math.min(1, snap.memUsedBytes / snap.memTotalBytes) : 0;
	const diskShare = snap.diskTotalBytes > 0 ? Math.min(1, snap.diskUsedBytes / snap.diskTotalBytes) : 0;

	return (
		<div className={styles.hostCard} data-ascend-host="">
			<div className={styles.hostHead}>
				<strong>Host resources</strong>
				<span>
					{snap.cpuCores} cores · load {snap.load1}
				</span>
			</div>
			<MetricRow label="CPU" share={cpuShare} value={`${Math.round(snap.cpuPercent)}%`} />
			<MetricRow
				label="Memory"
				share={memShare}
				value={`${formatBytes(snap.memUsedBytes)} / ${formatBytes(snap.memTotalBytes)}`}
			/>
			{snap.diskTotalBytes > 0 ? (
				<MetricRow
					label="Disk"
					share={diskShare}
					value={`${formatBytes(snap.diskUsedBytes)} / ${formatBytes(snap.diskTotalBytes)}`}
				/>
			) : null}
		</div>
	);
}

function MetricRow({
	label,
	share,
	value,
}: {
	readonly label: string;
	readonly share: number;
	readonly value: string;
}) {
	const level = share < 0.8 ? "neutral" : share < 0.95 ? "warning" : "negative";
	return (
		<div className={styles.hostRow}>
			<span className={styles.hostLabel}>{label}</span>
			<span aria-hidden="true" className={styles.hostMeter}>
				<span className={styles.hostFill} data-level={level} style={{ inlineSize: `${share * 100}%` }} />
			</span>
			<span className={styles.hostValue}>{value}</span>
		</div>
	);
}
