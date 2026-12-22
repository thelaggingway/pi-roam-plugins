// One machine: what it is, its metrics, ports and snapshots, its logs, and its files, read only when asked.

import { Button, Input, SegmentedControl } from "@earendil-works/elanor-react";
import { ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { ago, Badge, bytes, Card, Empty, Facts, Tabs, ui, usd } from "../shared/ui.tsx";
import { useAnswer } from "../shared/use-answer.ts";
import { Actions } from "./actions.tsx";
import type { Account } from "./app.tsx";
import { Commands } from "./commands.tsx";
import type { Fleet, Machine } from "./contract.ts";
import { Line } from "./line.tsx";
import { ProcessesView, RunView } from "./machine-run.tsx";
import { AccessView, SettingsView } from "./machine-settings.tsx";
import { TONES, WORDS } from "./machines.tsx";
import { type Spot, VIEWS, type View } from "./route.ts";
import { MachineSecrets } from "./secrets.tsx";
import { PortsTable, SnapshotsTable } from "./tabs.tsx";

type PageProps = {
	readonly account: Account;
	readonly fleet: Fleet;
	readonly org: string;
	readonly machine: string;
	readonly view: View;
	readonly onShow: (spot: Spot) => void;
	readonly again: () => void;
};

export function MachinePage({ account, fleet, org, machine: id, view, onShow, again }: PageProps) {
	const machine = fleet.machines.find((one) => one.id === id);
	if (machine === undefined)
		return (
			<Empty>
				This machine is gone.{" "}
				<button className={ui.link} onClick={() => onShow({ tab: "machines" })} type="button">
					All machines
				</button>
			</Empty>
		);
	const ports = fleet.ports.filter((port) => port.machine === id);
	return (
		<div data-instabox-detail={id} style={{ display: "contents" }}>
			<div className={ui.head}>
				<div className={ui.actions}>
					<button className={ui.link} onClick={() => onShow({ tab: "machines" })} type="button">
						Machines
					</button>
					<span className={ui.muted}>/</span>
					<strong>{machine.name}</strong>
					<Badge tone={TONES[machine.lifecycle]}>{WORDS[machine.lifecycle]}</Badge>
				</div>
				<Actions
					account={account}
					machine={machine}
					onDone={(action) => {
						again();
						if (action === "delete") onShow({ tab: "machines" });
					}}
				/>
			</div>
			<Tabs
				label={machine.name}
				onShow={(next) => onShow({ tab: "machines", machine: id, view: next })}
				shown={view}
				tabs={VIEWS}
			/>
			{view === "overview" ? (
				<Overview account={account} again={again} fleet={fleet} machine={machine} org={org} />
			) : view === "run" ? (
				<RunView account={account} machine={machine} />
			) : view === "processes" ? (
				<ProcessesView account={account} machine={machine} />
			) : view === "secrets" ? (
				<MachineSecrets account={account} machine={id} org={org} />
			) : view === "access" ? (
				<AccessView account={account} again={again} machine={machine}>
					{ports.length === 0 ? null : <PortsTable account={account} again={again} ports={ports} />}
				</AccessView>
			) : view === "settings" ? (
				<SettingsView
					account={account}
					again={again}
					machine={machine}
					onOpen={(next) => onShow({ tab: "machines", machine: next, view: "overview" })}
					org={org}
				/>
			) : view === "commands" ? (
				<Commands account={account} machine={machine.name} />
			) : view === "logs" ? (
				<LogsView account={account} machine={id} />
			) : (
				<FilesView account={account} machine={machine} />
			)}
		</div>
	);
}

function Overview({
	account,
	fleet,
	machine,
	org,
	again,
}: Omit<PageProps, "machine" | "view" | "onShow"> & { readonly machine: Machine }) {
	const cost = fleet.costs.find((one) => one.id === machine.id);
	const ports = fleet.ports.filter((port) => port.machine === machine.id);
	return (
		<>
			{machine.problems.map(({ label, detail }) => (
				<div className={ui.banner} key={label}>
					<span>
						<strong>{label}.</strong> {detail}
					</span>
				</div>
			))}
			<Metrics account={account} machine={machine} />
			<div className={ui.grid}>
				<Card title="Details">
					<Facts
						facts={[
							["ID", machine.id],
							["Template", machine.template],
							[
								"Size",
								`${machine.vcpus} vCPU, ${machine.memMiB / 1024} GiB memory${machine.gpu ? `, ${machine.gpu}` : ""}`,
							],
							["Disk", `${machine.diskGiB} GiB`],
							["User", machine.user || "–"],
							[
								"Labels",
								Object.entries(machine.labels)
									.map(([key, value]) => `${key}=${value}`)
									.join(", ") || "–",
							],
							["Running since", machine.runningSince === null ? "–" : ago(machine.runningSince)],
							["Max run", machine.maxRunMinutes === null ? "No limit" : `${machine.maxRunMinutes} min`],
							["Created", ago(machine.createdAt)],
							[
								"This month",
								cost === undefined
									? "–"
									: `${usd(cost.usd)} (compute ${usd(cost.computeUSD)}, disk ${usd(cost.diskUSD)}, traffic ${usd(cost.egressUSD)})`,
							],
						]}
					/>
				</Card>
				<AutoPause account={account} again={again} machine={machine} />
			</div>
			{ports.length === 0 ? null : (
				<Card title="Ports">
					<PortsTable account={account} again={again} ports={ports} />
				</Card>
			)}
			<MachineSnapshots account={account} machine={machine} org={org} />
		</>
	);
}

function Metrics({ account, machine }: { readonly account: Account; readonly machine: Machine }) {
	const { metrics } = account.plain;
	const [hours, setHours] = useState<1 | 24>(1);
	const running = machine.lifecycle === "running";
	const answer = useAnswer(
		account,
		running ? String(hours) : undefined,
		(ctx) => metrics({ machine: machine.id, hours }, ctx),
		30_000,
	);
	const samples = answer.value?.samples;
	const drawn = useMemo(() => {
		const of = (values: (one: NonNullable<typeof samples>[number]) => readonly number[]) =>
			(samples ?? []).map((one) => ({ at: Date.parse(one.at), values: values(one) }));
		return {
			cpu: of((one) => [one.cpuPct]),
			memory: of((one) => [one.memUsed]),
			net: of((one) => [one.netIn, one.netOut]),
			top: samples?.at(-1)?.memTotal ?? 0,
		};
	}, [samples]);
	if (!running) return <Empty>Metrics are read while the machine runs.</Empty>;
	return (
		<Card
			aside={
				<SegmentedControl.Root
					aria-label="Range"
					density="compact"
					onValueChange={([next]) => setHours(next === "24" ? 24 : 1)}
					value={[String(hours)]}
				>
					<SegmentedControl.Item value="1">1 hour</SegmentedControl.Item>
					<SegmentedControl.Item value="24">24 hours</SegmentedControl.Item>
				</SegmentedControl.Root>
			}
			name="metrics"
			title="Metrics"
		>
			<ErrorLine text={answer.error} />
			{samples === undefined ? null : samples.length === 0 ? (
				<Empty>No samples in this range yet.</Empty>
			) : (
				<div className={ui.grid}>
					<Line
						format={(value) => `${Math.round(value)}%`}
						label="CPU"
						points={drawn.cpu}
						series={[{ label: "CPU", color: "var(--series-1)" }]}
						top={100}
					/>
					<Line
						format={bytes}
						label="Memory"
						points={drawn.memory}
						series={[{ label: "Memory", color: "var(--series-1)" }]}
						top={drawn.top}
					/>
					<Line
						format={(value) => `${bytes(value)}/s`}
						label="Network"
						points={drawn.net}
						series={[
							{ label: "In", color: "var(--series-1)" },
							{ label: "Out", color: "var(--series-2)" },
						]}
					/>
				</div>
			)}
		</Card>
	);
}

const PAUSES = [
	[300, "5 minutes"],
	[900, "15 minutes"],
	[3600, "1 hour"],
	[14_400, "4 hours"],
	[0, "Never"],
] as const;

function AutoPause({
	account,
	machine: { id, autoPauseSeconds },
	again,
}: {
	readonly account: Account;
	readonly machine: Machine;
	readonly again: () => void;
}) {
	const { setAutoPause } = account.plain;
	const action = useAction(account);
	const known = PAUSES.some(([seconds]) => seconds === autoPauseSeconds);
	const pick = async (seconds: number) => {
		const result = await action.overlap((ctx) => setAutoPause({ machine: id, seconds }, ctx));
		if (result.kind === "done") again();
	};
	return (
		<Card title="Auto-pause">
			<p className={ui.muted} style={{ margin: 0 }}>
				Pauses the machine once it was idle this long. A paused machine keeps its memory and costs only its disk.
			</p>
			<select
				aria-label="Pause after"
				className={ui.select}
				data-instabox-pause=""
				onChange={(event) => void pick(Number(event.currentTarget.value))}
				value={autoPauseSeconds ?? ""}
			>
				{autoPauseSeconds === null ? <option value="">As the plan says</option> : null}
				{known || autoPauseSeconds === null ? null : (
					<option value={autoPauseSeconds}>{Math.round(autoPauseSeconds / 60)} minutes</option>
				)}
				{PAUSES.map(([seconds, label]) => (
					<option key={seconds} value={seconds}>
						{label}
					</option>
				))}
			</select>
			<ErrorLine text={action.error} />
		</Card>
	);
}

function MachineSnapshots({
	account,
	machine,
	org,
}: {
	readonly account: Account;
	readonly machine: Machine;
	readonly org: string;
}) {
	const { snapshots, saveSnapshot } = account.plain;
	const answer = useAnswer(account, org, (ctx) => snapshots({ org }, ctx));
	const save = useAction(account);
	const [name, setName] = useState("");
	const rows = answer.value?.snapshots.filter((one) => one.machine === machine.id);
	const submit = async () => {
		const result = await save.run((ctx) => saveSnapshot({ machine: machine.id, name: name.trim() }, ctx));
		if (result.kind !== "done") return;
		setName("");
		answer.again();
	};
	return (
		<Card title="Snapshots">
			<form
				className={ui.form}
				onSubmit={(event) => {
					event.preventDefault();
					void submit();
				}}
			>
				<Input
					aria-label="Snapshot name"
					onChange={(event) => setName(event.currentTarget.value)}
					placeholder="Name"
					value={name}
				/>
				<Button disabled={name.trim() === ""} hierarchy="secondary" pending={save.pending} type="submit">
					Save snapshot
				</Button>
			</form>
			<ErrorLine text={save.error ?? answer.error} />
			{rows === undefined ? null : rows.length === 0 ? (
				<Empty>No snapshot of this machine.</Empty>
			) : (
				<SnapshotsTable account={account} again={answer.again} snapshots={rows} />
			)}
		</Card>
	);
}

function LogsView({ account, machine }: { readonly account: Account; readonly machine: string }) {
	const { logs } = account.plain;
	const answer = useAnswer(account, machine, (ctx) => logs({ machine }, ctx));
	return (
		<>
			<Card
				aside={
					<Button density="compact" hierarchy="secondary" onClick={answer.again} pending={answer.pending}>
						Read again
					</Button>
				}
				title="Console"
			>
				<ErrorLine text={answer.error} />
				{answer.value === undefined ? null : (
					<pre className={ui.code} data-instabox-console="">
						{answer.value.console || "The console is empty."}
					</pre>
				)}
			</Card>
			<Card title="What happened to it">
				{answer.value?.operations.map(({ id, type, state, trigger, at, error }) => (
					<div className={ui.actions} key={id}>
						<Badge tone={state === "succeeded" ? "good" : state === "failed" ? "bad" : "busy"}>{type}</Badge>
						<span className={ui.muted}>
							{ago(at)}
							{trigger === "" ? "" : `, by ${trigger}`}
							{error === "" ? "" : `: ${error}`}
						</span>
					</div>
				))}
			</Card>
		</>
	);
}

function FilesView({ account, machine }: { readonly account: Account; readonly machine: Machine }) {
	const { files } = account.plain;
	// Nothing is read before a press: the read runs in the machine and counts as activity.
	const [path, setPath] = useState<string>();
	const [typed, setTyped] = useState("/data/workspace");
	const answer = useAnswer(account, path, (ctx) => files({ machine: machine.id, path: path ?? "/" }, ctx));
	if (machine.lifecycle !== "running")
		return <Empty>Files are read from a running machine. Reading them now would resume it.</Empty>;
	const open = (next: string) => {
		setTyped(next);
		if (next === path) answer.again();
		else setPath(next);
	};
	const found = answer.value;
	const parent = path === undefined || path === "/" ? undefined : path.replace(/\/[^/]*$/, "") || "/";
	return (
		<Card title="Files">
			<form
				className={ui.form}
				onSubmit={(event) => {
					event.preventDefault();
					if (typed.startsWith("/")) open(typed);
				}}
			>
				<Input aria-label="Path" onChange={(event) => setTyped(event.currentTarget.value)} value={typed} />
				<Button hierarchy="secondary" pending={answer.pending} type="submit">
					Read
				</Button>
			</form>
			<ErrorLine text={answer.error} />
			{path === undefined ? <Empty>Reading runs in the machine, so nothing is read until you ask.</Empty> : null}
			{found === undefined ? null : found.kind === "folder" ? (
				<ul className={ui.rows} data-instabox-files="">
					{parent === undefined ? null : (
						<li>
							<button className={ui.rowLink} onClick={() => open(parent)} type="button">
								..
							</button>
						</li>
					)}
					{found.entries.map(({ name, kind, size, modified }) => (
						<li key={name}>
							<button
								className={ui.rowLink}
								onClick={() => open(`${found.path === "/" ? "" : found.path}/${name}`)}
								type="button"
							>
								<span className={ui.rowTitle}>
									{name}
									{kind === "dir" ? "/" : ""}
								</span>
								<span className={ui.muted}>
									{kind === "dir" ? "folder" : bytes(size)}, {ago(modified)}
								</span>
							</button>
						</li>
					))}
				</ul>
			) : (
				<>
					{parent === undefined ? null : (
						<button className={ui.link} onClick={() => open(parent)} type="button">
							Back to {parent}
						</button>
					)}
					<pre className={ui.code} data-instabox-file="">
						{found.binary ? "A binary file." : found.content}
					</pre>
					{found.truncated ? <p className={ui.muted}>Only its start is shown.</p> : null}
				</>
			)}
		</Card>
	);
}
