// Fleet Dashboard view (`fleet.instabox`): single-screen visibility & control over every
// Pi-Roam-managed InstaBox VM, its bound Pi Roam threads, base template / snapshot defaults,
// dedicated vs. shared multi-thread mode, cleanup verification, and safe cloud deletion.

import { Button, Chip, Notice, Text } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type SessionId, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddThing,
	ConfirmSheet,
	ErrorLine,
	useAction,
	useHeld,
	useMe,
	useThing,
	useThings,
	useWatch,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";
import type { AscendViewProps } from "../ascend/contract.web.ts";
import { isAway } from "../ascend/tree.ts";
import { type Session, usePi } from "../shared/sessions/sessions.ts";
import {
	type CleanupCheckResult,
	type DeleteResult,
	INSTABOX_TEMPLATE_PRESETS,
	type InstaboxMachineId,
	InstaboxMachineKind,
} from "./contract.ts";
import styles from "./fleet-dashboard.module.css";
import { InstaboxController, SHARED_MULTI_SESSION } from "./own.ts";

const CONTROLLER_READ = ["config"] as const;
const MACHINE_READ = ["status"] as const;
const NO_READ = [] as const;
const MAKE_BOX = { kind: InstaboxMachineKind.name } as const;
const TEMPLATE_OPTIONS = INSTABOX_TEMPLATE_PRESETS.filter((p) => p.value !== "custom");

type BoxFilter = "all" | "running" | "paused" | "cleanup";

function chipSemanticFor(cloudState: string): "positive" | "warning" | "negative" | "neutral" {
	switch (cloudState) {
		case "running":
			return "positive";
		case "suspended":
		case "stopped":
		case "provisioning":
			return "warning";
		case "quarantined":
			return "negative";
		default:
			return "neutral";
	}
}

export function FleetDashboard({ threads, openSession }: Partial<AscendViewProps>) {
	const pi = usePi();
	const me = useMe();
	const machines = useThings(pi, { kind: InstaboxMachineKind });
	const rows = machines.kind === "ready" ? machines.rows : [];
	const controllerHold = useHeld(InstaboxController, {}, CONTROLLER_READ);
	const [adding, setAdding] = useState(false);
	const [boxFilter, setBoxFilter] = useState<BoxFilter>("all");
	const [boxMeta, setBoxMeta] = useState<
		ReadonlyMap<
			string,
			{ readonly cloudState: string; readonly activeLeases: number; readonly allThreadsAway: boolean }
		>
	>(() => new Map());

	const sessionsByMachine = useMemo(() => {
		const map = new Map<string, Session[]>();
		if (!threads) return map;
		for (const session of threads.sessions.rows) {
			const machine = threads.agents.get(session.id)?.machine;
			if (!machine) continue;
			const list = map.get(machine) ?? [];
			list.push(session);
			map.set(machine, list);
		}
		return map;
	}, [threads]);

	const reportMeta = useMemo(
		() => (id: string, cloudState: string, activeLeases: number, allThreadsAway: boolean) => {
			setBoxMeta((current) => {
				const prev = current.get(id);
				if (
					prev?.cloudState === cloudState &&
					prev?.activeLeases === activeLeases &&
					prev?.allThreadsAway === allThreadsAway
				)
					return current;
				const copy = new Map(current);
				copy.set(id, { cloudState, activeLeases, allThreadsAway });
				return copy;
			});
		},
		[],
	);

	const summary = useMemo(() => {
		let running = 0;
		let paused = 0;
		let leases = 0;
		let cleanupCandidates = 0;
		for (const row of rows) {
			const meta = boxMeta.get(row.thing);
			if (meta?.cloudState === "running") running++;
			else if (meta?.cloudState === "suspended" || meta?.cloudState === "stopped") paused++;
			leases += meta?.activeLeases ?? 0;
			if (meta?.allThreadsAway) cleanupCandidates++;
		}
		return { total: rows.length, running, paused, leases, cleanupCandidates };
	}, [rows, boxMeta]);

	const filteredRows = useMemo(() => {
		if (boxFilter === "all") return rows;
		return rows.filter((row) => {
			const meta = boxMeta.get(row.thing);
			if (boxFilter === "running") return meta?.cloudState === "running";
			if (boxFilter === "paused") return meta?.cloudState === "suspended" || meta?.cloudState === "stopped";
			return meta?.allThreadsAway === true;
		});
	}, [rows, boxMeta, boxFilter]);

	const isOwner = me?.kind === "person" && me.owner;
	const deletionArmed = controllerHold.kind === "ready" ? controllerHold.held.data.config.deletionArmed : false;

	return (
		<div className={styles.page} data-fleet-dashboard="">
			<div className={styles.header}>
				<div className={styles.headerTitle}>
					<h2>InstaBox Fleet</h2>
					<p className={styles.headerSub}>
						Pi-Roam-managed cloud VMs, their bound threads, base image / snapshot defaults, and safe lifecycle
						controls.
					</p>
				</div>
				<div className={styles.headerActions}>
					{pi !== PI_WORKSPACE && isOwner ? (
						<Button data-fleet-add-vm="" hierarchy="primary" onClick={() => setAdding(true)} type="button">
							+ New InstaBox VM
						</Button>
					) : null}
				</div>
			</div>

			{adding && pi !== PI_WORKSPACE ? (
				<AddThing
					onAdded={() => setAdding(false)}
					onClose={() => setAdding(false)}
					opens
					start={MAKE_BOX}
					workspace={pi}
				/>
			) : null}

			<div className={styles.statsRow}>
				<div className={styles.statCard}>
					<span className={styles.statLabel}>Managed VMs</span>
					<span className={styles.statValue}>{summary.total}</span>
				</div>
				<div className={styles.statCard}>
					<span className={styles.statLabel}>Running</span>
					<span className={styles.statValue}>{summary.running}</span>
				</div>
				<div className={styles.statCard}>
					<span className={styles.statLabel}>Paused</span>
					<span className={styles.statValue}>{summary.paused}</span>
				</div>
				<div className={styles.statCard}>
					<span className={styles.statLabel}>Active leases</span>
					<span className={styles.statValue}>{summary.leases}</span>
				</div>
				<div className={styles.statCard}>
					<span className={styles.statLabel}>Safe to clean up</span>
					<span className={styles.statValue}>{summary.cleanupCandidates}</span>
				</div>
			</div>

			{isOwner && controllerHold.kind === "ready" ? <BaseImageDefaults held={controllerHold.held} /> : null}

			<div className={styles.filterRow}>
				{(
					[
						["all", `All (${summary.total})`],
						["running", `Running (${summary.running})`],
						["paused", `Paused (${summary.paused})`],
						["cleanup", `No active threads (${summary.cleanupCandidates})`],
					] as const
				).map(([key, label]) => (
					<button aria-pressed={boxFilter === key} key={key} onClick={() => setBoxFilter(key)} type="button">
						{label}
					</button>
				))}
			</div>

			{filteredRows.length === 0 ? (
				<div className={styles.emptyCard}>
					<Text>
						{rows.length === 0
							? "No InstaBox VMs registered yet. Start a thread with “Run in InstaBox VM” on Home or click + New InstaBox VM above."
							: "No VMs match this filter."}
					</Text>
				</div>
			) : (
				<div className={styles.grid}>
					{filteredRows.map((row) => (
						<FleetBoxCard
							deletionArmed={deletionArmed}
							key={row.thing}
							linkedSessions={sessionsByMachine.get(row.thing) ?? []}
							name={row.name}
							onMeta={reportMeta}
							openSession={openSession}
							pi={pi}
							thing={row.thing}
							threads={threads}
						/>
					))}
				</div>
			)}
		</div>
	);
}

type ReadyController = Extract<
	ReturnType<typeof useHeld<typeof InstaboxController, typeof CONTROLLER_READ>>,
	{ kind: "ready" }
>["held"];

function BaseImageDefaults({ held }: { readonly held: ReadyController }) {
	const cfg = held.data.config;
	const [template, setTemplate] = useState(cfg.defaultTemplate || "universal");
	const [snapshotId, setSnapshotId] = useState(cfg.defaultSnapshotId);
	const [autoSuspend, setAutoSuspend] = useState(String(cfg.defaultAutoSuspendSeconds));
	const [saved, setSaved] = useState(false);
	const saving = useAction(held);
	const arming = useAction(held);
	const secret = useAction(held);

	useEffect(() => {
		setTemplate(cfg.defaultTemplate || "universal");
		setSnapshotId(cfg.defaultSnapshotId);
		setAutoSuspend(String(cfg.defaultAutoSuspendSeconds));
	}, [cfg.defaultTemplate, cfg.defaultSnapshotId, cfg.defaultAutoSuspendSeconds]);

	const save = () => {
		const suspendNum = Number.parseInt(autoSuspend.trim(), 10);
		setSaved(false);
		void saving.run(async (ctx) => {
			await held.plain.configure(
				{
					defaultTemplate: template.trim() || "universal",
					defaultSnapshotId: snapshotId.trim(),
					defaultAutoSuspendSeconds: Number.isNaN(suspendNum) ? cfg.defaultAutoSuspendSeconds : suspendNum,
				},
				ctx,
			);
			setSaved(true);
		});
	};

	return (
		<div className={styles.defaultsCard} data-fleet-base-defaults="">
			<div className={styles.defaultsHead}>
				<h3>Base VM Template &amp; Snapshot Defaults</h3>
				<div className={styles.headerActions}>
					<Chip.Root semantic={cfg.deletionArmed ? "warning" : "neutral"} variant="soft">
						<Chip.Label>{cfg.deletionArmed ? "Cloud deletion armed" : "Audit-only (safe)"}</Chip.Label>
					</Chip.Root>
					<Button
						density="compact"
						hierarchy="secondary"
						onClick={() =>
							void arming.run((ctx) => held.plain.configure({ deletionArmed: !cfg.deletionArmed }, ctx))
						}
						pending={arming.pending}
						type="button"
					>
						{cfg.deletionArmed ? "Disarm deletion" : "Arm cloud deletion"}
					</Button>
				</div>
			</div>
			<div className={styles.defaultsForm}>
				<label className={styles.field}>
					<span>Default template</span>
					<select onChange={(e) => setTemplate(e.target.value)} value={template}>
						{TEMPLATE_OPTIONS.map((opt) => (
							<option key={opt.value} value={opt.value}>
								{opt.label}
							</option>
						))}
						{!TEMPLATE_OPTIONS.some((opt) => opt.value === template) ? (
							<option value={template}>{template}</option>
						) : null}
					</select>
				</label>
				<label className={styles.field}>
					<span>Base snapshot ID (optional; overrides template)</span>
					<input
						onChange={(e) => setSnapshotId(e.target.value)}
						placeholder="sn_… (leave blank for template)"
						type="text"
						value={snapshotId}
					/>
				</label>
				<label className={styles.field}>
					<span>Idle auto-suspend (seconds)</span>
					<input
						onChange={(e) => setAutoSuspend(e.target.value)}
						placeholder="600"
						type="number"
						value={autoSuspend}
					/>
				</label>
				<Button density="compact" onClick={save} pending={saving.pending} type="button">
					{saved ? "Saved" : "Save defaults"}
				</Button>
			</div>
			<p className={styles.headerSub}>
				New VMs from Home and parent-thread <code>fleet_instabox__create_box</code> inherit the base snapshot ID if
				set, otherwise the default template. Deleting a VM keeps all Pi Roam thread transcripts intact on your host.
			</p>
			<div className={styles.defaultsHead}>
				<h3>Secrets for new VMs</h3>
				<Button
					density="compact"
					hierarchy="secondary"
					pending={secret.pending}
					type="button"
					onClick={() => void secret.run((ctx) => held.plain.configure({ githubSecret: !cfg.githubSecret }, ctx))}
				>
					{cfg.githubSecret ? "Disable GH_TOKEN" : "Enable GH_TOKEN"}
				</Button>
			</div>
			<p className={styles.headerSub}>
				GitHub access: <strong>{cfg.githubSecret ? "On" : "Off"}</strong>. Applies immediately to future Fleet VMs,
				including agent-created VMs. Existing VMs are unchanged. Only enable for trusted workloads: code in the VM
				can use the GitHub permissions of your InstaBox proxy secret.
			</p>
			<ErrorLine text={secret.error ?? saving.error ?? arming.error} />
		</div>
	);
}

function FleetBoxCard({
	pi,
	thing,
	name,
	linkedSessions,
	threads,
	openSession,
	deletionArmed,
	onMeta,
}: {
	readonly pi: WorkspaceId;
	readonly thing: ThingId;
	readonly name: string;
	readonly linkedSessions: readonly Session[];
	readonly threads: AscendViewProps["threads"];
	readonly openSession: ((session: SessionId) => void) | undefined;
	readonly deletionArmed: boolean;
	readonly onMeta: (id: string, cloudState: string, activeLeases: number, allThreadsAway: boolean) => void;
}) {
	const hold = useThing(InstaboxMachineKind, pi, thing as InstaboxMachineId, MACHINE_READ);
	const manage = hold.kind === "ready" ? hold.held.can.manage : undefined;
	const parentWs = useWorkspace(pi, NO_READ);
	const removeThing = parentWs.kind === "ready" ? parentWs.held.can.move?.removeThing : undefined;

	const cloudState = useWatch(manage?.cloudState) ?? "unknown";
	const machineId = useWatch(manage?.machineId) ?? "";
	const template = useWatch(manage?.template) ?? "";
	const snapshotId = useWatch(manage?.snapshotId) ?? "";
	const workspaceDir = useWatch(manage?.workspaceDir) ?? "/data/workspace";
	const boundSessionId = useWatch(manage?.boundSessionId) ?? "";
	const activeLeaseCount = useWatch(manage?.activeLeaseCount) ?? 0;
	const cleanupStatus = useWatch(manage?.cleanupStatus) ?? "idle";
	const settledAt = useWatch(manage?.settledAt) ?? 0;

	const isShared = boundSessionId === SHARED_MULTI_SESSION;
	const isSettled = settledAt > 0;

	// Combine agent-matched sessions and directly bound session ID.
	const allLinked = useMemo(() => {
		const seen = new Set<string>(linkedSessions.map((s) => s.id));
		const list = [...linkedSessions];
		if (boundSessionId !== "" && boundSessionId !== SHARED_MULTI_SESSION && !seen.has(boundSessionId) && threads) {
			const match = threads.sessions.rows.find((s) => s.id === boundSessionId);
			if (match) list.push(match);
		}
		return list;
	}, [linkedSessions, boundSessionId, threads]);

	const now = threads?.now ?? Date.now();
	const activeLinkedCount = allLinked.filter((s) => !isAway(s, threads?.triage.of.get(s.id), now)).length;
	const allThreadsAway = activeLinkedCount === 0;

	useEffect(() => {
		onMeta(thing, cloudState, activeLeaseCount, allThreadsAway);
	}, [thing, cloudState, activeLeaseCount, allThreadsAway, onMeta]);

	const waking = useAction(manage);
	const pausing = useAction(manage);
	const switchingShare = useAction(manage);
	const verifying = useAction(manage);
	const settling = useAction(manage);
	const deleting = useAction(manage);
	const removing = useAction();

	const [cleanupRes, setCleanupRes] = useState<CleanupCheckResult>();
	const [deleteRes, setDeleteRes] = useState<DeleteResult>();
	const [confirmRemove, setConfirmRemove] = useState(false);

	const busy =
		waking.pending ||
		pausing.pending ||
		switchingShare.pending ||
		verifying.pending ||
		settling.pending ||
		deleting.pending ||
		removing.pending;

	const err =
		waking.error ??
		pausing.error ??
		switchingShare.error ??
		verifying.error ??
		settling.error ??
		deleting.error ??
		removing.error;

	return (
		<div className={styles.boxCard} data-fleet-box={thing}>
			<div className={styles.boxTop}>
				<div className={styles.boxTitle}>
					<strong>{name}</strong>
					<span className={styles.mono}>{machineId || thing}</span>
				</div>
				<Chip.Root semantic={chipSemanticFor(cloudState)} variant="soft">
					<Chip.Label>{cloudState}</Chip.Label>
				</Chip.Root>
			</div>

			<div className={styles.metaRow}>
				<span>{snapshotId ? `Snapshot: ${snapshotId}` : `Template: ${template || "universal"}`}</span>
				<span>{isShared ? "Shared (multi-thread / worktrees)" : "Dedicated (1 thread)"}</span>
				<span>Dir: {workspaceDir}</span>
				<span>Leases: {activeLeaseCount}</span>
				<span>Cleanup: {cleanupStatus}</span>
			</div>

			<div className={styles.threadsBox}>
				<span className={styles.threadsLabel}>Linked Threads ({allLinked.length})</span>
				{allLinked.length === 0 ? (
					<span className={styles.settledHint}>
						{boundSessionId && boundSessionId !== SHARED_MULTI_SESSION
							? `Bound session (${boundSessionId.slice(0, 8)}…) is archived or removed — safe to pause or delete.`
							: "No active threads attached."}
					</span>
				) : (
					<div className={styles.threadList}>
						{allLinked.map((s) => {
							const away = isAway(s, threads?.triage.of.get(s.id), now);
							const label = away
								? "Settled"
								: s.state === "working"
									? "Working"
									: s.state === "waiting" || s.state === "failed"
										? "Needs you"
										: "Idle";
							return (
								<button
									className={styles.threadRow}
									key={s.id}
									onClick={() => openSession?.(s.id)}
									type="button"
								>
									<span className={styles.threadName}>{s.name}</span>
									<span className={styles.threadBadge}>{label}</span>
								</button>
							);
						})}
					</div>
				)}
				{allLinked.length > 0 && allThreadsAway ? (
					<span className={styles.settledHint}>
						All linked threads are settled — safe to verify &amp; delete VM.
					</span>
				) : null}
			</div>

			{manage !== undefined ? (
				<div className={styles.actionsRow}>
					{cloudState !== "running" ? (
						<Button
							density="compact"
							disabled={busy || cloudState === "quarantined"}
							hierarchy="primary"
							onClick={() => void waking.run((ctx) => manage.wake(ctx))}
							pending={waking.pending}
							type="button"
						>
							Wake
						</Button>
					) : (
						<Button
							density="compact"
							disabled={busy}
							hierarchy="secondary"
							onClick={() => void pausing.run((ctx) => manage.pause(ctx))}
							pending={pausing.pending}
							type="button"
						>
							Pause
						</Button>
					)}
					<Button
						density="compact"
						disabled={busy}
						hierarchy="secondary"
						onClick={() =>
							void switchingShare.run((ctx) =>
								manage.bindSession({ sessionId: isShared ? "" : SHARED_MULTI_SESSION }, ctx),
							)
						}
						pending={switchingShare.pending}
						type="button"
					>
						{isShared ? "Make dedicated" : "Allow multi-thread"}
					</Button>
					<Button
						density="compact"
						disabled={busy}
						hierarchy="secondary"
						onClick={() =>
							void verifying.run(async (ctx) => {
								setCleanupRes(await manage.verifyCleanup(ctx));
							})
						}
						pending={verifying.pending}
						type="button"
					>
						Verify cleanup
					</Button>
					{!isSettled ? (
						<Button
							density="compact"
							disabled={busy}
							hierarchy="secondary"
							onClick={() => void settling.run((ctx) => manage.settle({ gracePeriodMs: 0 }, ctx))}
							pending={settling.pending}
							type="button"
						>
							Settle VM
						</Button>
					) : (
						<Button
							density="compact"
							disabled={busy}
							hierarchy="secondary"
							onClick={() => void settling.run((ctx) => manage.reopen(ctx))}
							pending={settling.pending}
							type="button"
						>
							Reopen
						</Button>
					)}
					<Button
						density="compact"
						disabled={busy || !isSettled || cleanupStatus !== "clean"}
						hierarchy="secondary"
						onClick={() =>
							void deleting.run(async (ctx) => {
								setDeleteRes(await manage.requestDelete(machineId ? { confirmMachineId: machineId } : {}, ctx));
							})
						}
						pending={deleting.pending}
						semantic="negative"
						title={
							!isSettled || cleanupStatus !== "clean"
								? "Settle VM and Verify cleanup (clean git tree) first"
								: deletionArmed
									? "Permanently delete this cloud VM (thread history stays in Pi Roam)"
									: "Audit-only dry run (arm cloud deletion above to delete)"
						}
						type="button"
					>
						Delete cloud VM
					</Button>
					{removeThing !== undefined ? (
						<Button
							density="compact"
							disabled={busy}
							hierarchy="tertiary"
							onClick={() => setConfirmRemove(true)}
							title="Remove this VM entry from Pi Roam (cloud VM is kept unless deleted above)"
							type="button"
						>
							Detach
						</Button>
					) : null}
				</div>
			) : null}

			{cleanupRes !== undefined ? (
				<Notice.Root live={false} semantic={cleanupRes.clean ? "information" : "negative"}>
					<Notice.Icon />
					<Notice.Title>
						{cleanupRes.clean
							? "Clean (0 dirty files, 0 stashes, 0 unpushed commits)."
							: `Quarantined: ${cleanupRes.reasons.join(", ")}`}
					</Notice.Title>
				</Notice.Root>
			) : null}

			{deleteRes !== undefined ? (
				<Notice.Root live={false} semantic={deleteRes.deleted ? "warning" : "information"}>
					<Notice.Icon />
					<Notice.Title>
						{deleteRes.deleted
							? "Cloud VM deleted. Thread transcripts remain preserved in Pi Roam."
							: deleteRes.auditOnly
								? `Audit-only mode (${deleteRes.reason}): arm cloud deletion above to delete.`
								: `Blocked (${deleteRes.reason}): cloud VM retained.`}
					</Notice.Title>
				</Notice.Root>
			) : null}

			<ErrorLine text={err} />

			{confirmRemove && removeThing !== undefined ? (
				<ConfirmSheet
					act="Detach"
					onClose={() => setConfirmRemove(false)}
					onConfirm={async (ctx) => {
						await removeThing({ thing }, ctx);
					}}
					text="Detaches this VM from Pi Roam's machine list. Existing thread transcripts stay intact, and the cloud VM itself is not deleted."
					title={`Detach “${name}”?`}
				/>
			) : null}
		</div>
	);
}
