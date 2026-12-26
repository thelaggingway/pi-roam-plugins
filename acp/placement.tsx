import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useMe, useThing, useThings, useWatch } from "@earendil-works/pi-roam/v1/web";
import { type InstaboxMachineId, InstaboxMachineKind } from "../fleet-instabox/contract.ts";
import { usePi } from "../shared/sessions/sessions.ts";
import type { PiPlacement } from "./contract.ts";
import styles from "./web.module.css";

const READ = ["status"] as const;
function SharedOption({
	workspace,
	id,
	name,
	selected,
}: {
	workspace: WorkspaceId;
	id: string;
	name: string;
	selected: boolean;
}) {
	const hold = useThing(InstaboxMachineKind, workspace, id as InstaboxMachineId, READ);
	const manage = hold.kind === "ready" ? hold.held.can.manage : undefined;
	const shared = useWatch(manage?.boundSessionId) === "*";
	if (!shared && !selected) return null;
	return (
		<option disabled={!shared} value={id}>
			{name} · {id.slice(-8)}
			{shared ? "" : " · unavailable"}
		</option>
	);
}
export function incomplete(p?: PiPlacement) {
	return (p?.mode === "shared" && !p.machine) || (!!p && p.mode !== "new" && !p.repo.startsWith("/"));
}
export function Placement({
	value,
	change,
	disabled,
}: {
	value: PiPlacement | undefined;
	change: (value?: PiPlacement) => void;
	disabled: boolean;
}) {
	const me = useMe();
	if (me?.kind !== "person" || !me.owner)
		return value ? <strong>Fleet unavailable. Review owner access.</strong> : null;
	return <OwnerPlacement value={value} change={change} disabled={disabled} />;
}
function OwnerPlacement({
	value,
	change,
	disabled,
}: {
	value: PiPlacement | undefined;
	change: (value?: PiPlacement) => void;
	disabled: boolean;
}) {
	const pi = usePi();
	const machines = useThings(pi, { kind: InstaboxMachineKind });
	const rows = machines.kind === "ready" ? machines.rows : [];
	return (
		<>
			<label>
				Pi working environment{" "}
				<select
					className={styles.select}
					disabled={disabled}
					value={value?.mode ?? "scratch"}
					onChange={(e) =>
						change(
							e.target.value === "shared"
								? { mode: "shared", machine: "", repo: "/data/workspace" }
								: e.target.value === "new-shared"
									? { mode: "new-shared", repo: "/data/workspace" }
									: e.target.value === "new"
										? { mode: "new" }
										: undefined,
						)
					}
				>
					<option value="scratch">Private scratch</option>
					<option value="new">New dedicated InstaBox · Fleet defaults</option>
					<option value="new-shared">New shared InstaBox · Fleet snapshot</option>
					<option value="shared">Existing shared InstaBox · new Git worktree</option>
				</select>
			</label>
			{(value?.mode === "new" || value?.mode === "new-shared") && (
				<strong>Approval provisions a VM and may incur charges.</strong>
			)}
			{value?.mode === "shared" && (
				<label>
					Shared VM{" "}
					<select
						className={styles.select}
						disabled={disabled}
						value={value.machine}
						onChange={(e) => change({ ...value, machine: e.target.value })}
					>
						<option value="">Choose shared VM…</option>
						{value.machine && !rows.some((r) => r.thing === value.machine) && (
							<option disabled value={value.machine}>
								Unavailable · {value.machine}
							</option>
						)}
						{rows.map((r) => (
							<SharedOption
								key={r.thing}
								workspace={pi}
								id={r.thing}
								name={r.name}
								selected={value.machine === r.thing}
							/>
						))}
					</select>
				</label>
			)}
			{value?.mode === "new-shared" && (
				<small>
					Requires a Fleet default snapshot with a committed Git checkout under /data/workspace. For later children
					choose the existing shared VM.
				</small>
			)}
			{value && value.mode !== "new" && (
				<>
					<label>
						Absolute Git repository on VM
						<input
							className={styles.input}
							disabled={disabled}
							value={value.repo}
							maxLength={4096}
							onChange={(e) => change({ ...value, repo: e.target.value })}
						/>
					</label>
					<strong>Approval may wake the VM. Other threads there can access files.</strong>
				</>
			)}
		</>
	);
}
