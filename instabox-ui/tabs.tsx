// The workspace's other tabs: snapshots, ports, and what it costs.

import { Button, Input } from "@earendil-works/elanor-react";
import { ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { number, record, text } from "../shared/json.ts";
import { ago, Badge, bytes, Card, Empty, Facts, Tiles, ui, usd } from "../shared/ui.tsx";
import { useAnswer } from "../shared/use-answer.ts";
import type { Account } from "./app.tsx";
import type { Port, Snapshot } from "./contract.ts";
import { NewMachine } from "./create.tsx";
import { Errors, Field, useChange, useRead } from "./parts.tsx";

export function SnapshotsTab({
	account,
	org,
	names,
	onOpen,
}: {
	readonly account: Account;
	readonly org: string;
	readonly names: ReadonlyMap<string, string>;
	readonly onOpen: (machine: string) => void;
}) {
	const { snapshots } = account.plain;
	const answer = useAnswer(account, org, (ctx) => snapshots({ org }, ctx));
	const [from, setFrom] = useState<Snapshot>();
	return (
		<>
			{from === undefined ? null : (
				<NewMachine
					account={account}
					onClose={() => setFrom(undefined)}
					onMade={onOpen}
					org={org}
					snapshot={from}
				/>
			)}
			<ErrorLine text={answer.error} />
			{answer.value === undefined ? null : answer.value.snapshots.length === 0 ? (
				<Empty>No snapshots yet. Save one from a machine's page.</Empty>
			) : (
				<SnapshotsTable
					account={account}
					again={answer.again}
					names={names}
					onMake={setFrom}
					snapshots={answer.value.snapshots}
				/>
			)}
		</>
	);
}

/** Snapshots as a table; with `names`, the machine each is of. */
export function SnapshotsTable({
	account,
	snapshots,
	names,
	again,
	onMake,
}: {
	readonly onMake?: (snapshot: Snapshot) => void;
	readonly account: Account;
	readonly snapshots: readonly Snapshot[];
	readonly names?: ReadonlyMap<string, string>;
	readonly again: () => void;
}) {
	return (
		<div className={ui.tableWrap}>
			<table className={ui.table} data-instabox-snapshots="">
				<thead>
					<tr>
						<th>Snapshot</th>
						<th>Status</th>
						{names === undefined ? null : <th>Machine</th>}
						<th>Template</th>
						<th data-number="">Size</th>
						<th>Made</th>
						<th>Actions</th>
					</tr>
				</thead>
				<tbody>
					{snapshots.map((one) => (
						<tr key={one.id}>
							<td>{one.name}</td>
							<td>
								<Badge tone={one.status === "ready" ? "good" : one.status === "failed" ? "bad" : "busy"}>
									{one.error || one.status}
								</Badge>
							</td>
							{names === undefined ? null : <td>{names.get(one.machine) ?? "Deleted machine"}</td>}
							<td>{one.template}</td>
							<td data-number="">{bytes(one.bytes)}</td>
							<td className={ui.muted}>{ago(one.createdAt)}</td>
							<td>
								<span className={ui.actions}>
									{onMake === undefined ? null : (
										<Button
											density="compact"
											disabled={one.status !== "ready"}
											hierarchy="secondary"
											onClick={() => onMake(one)}
										>
											New machine
										</Button>
									)}
									<DeleteSnapshot account={account} again={again} snapshot={one} />
								</span>
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

function DeleteSnapshot({
	account,
	snapshot: { id, name },
	again,
}: {
	readonly account: Account;
	readonly snapshot: Snapshot;
	readonly again: () => void;
}) {
	const { deleteSnapshot } = account.plain;
	const [asked, setAsked] = useState(false);
	const action = useAction(account);
	const remove = async () => {
		const result = await action.run((ctx) => deleteSnapshot({ snapshot: id, confirm: id }, ctx));
		if (result.kind === "done") again();
		else setAsked(false);
	};
	return (
		<span className={ui.actions}>
			{asked ? (
				<>
					<span>Delete {name}?</span>
					<Button density="compact" onClick={remove} pending={action.pending} semantic="negative">
						Delete
					</Button>
					<Button density="compact" hierarchy="tertiary" onClick={() => setAsked(false)}>
						Keep
					</Button>
				</>
			) : (
				<Button density="compact" hierarchy="tertiary" onClick={() => setAsked(true)} semantic="negative">
					Delete
				</Button>
			)}
			<ErrorLine text={action.error} />
		</span>
	);
}

export function PortsTab({
	account,
	ports,
	names,
	onOpen,
	again,
}: {
	readonly account: Account;
	readonly ports: readonly Port[];
	readonly names: ReadonlyMap<string, string>;
	readonly onOpen: (machine: string) => void;
	readonly again: () => void;
}) {
	return ports.length === 0 ? (
		<Empty>No published ports. Publish one on a machine's Access tab.</Empty>
	) : (
		<PortsTable account={account} again={again} names={names} onOpen={onOpen} ports={ports} />
	);
}

export function PortsTable({
	account,
	ports,
	names,
	onOpen,
	again,
}: {
	readonly account: Account;
	readonly ports: readonly Port[];
	readonly names?: ReadonlyMap<string, string>;
	readonly onOpen?: (machine: string) => void;
	readonly again: () => void;
}) {
	return (
		<div className={ui.tableWrap}>
			<table className={ui.table} data-instabox-ports="">
				<thead>
					<tr>
						<th data-number="">Port</th>
						<th>Name</th>
						{names === undefined ? null : <th>Machine</th>}
						<th>Access</th>
						<th>Address</th>
						<th>Published</th>
						<th>Actions</th>
					</tr>
				</thead>
				<tbody>
					{ports.map((one) => (
						<tr key={`${one.machine}:${one.port}`}>
							<td data-number="">{one.port}</td>
							<td>{one.name || "–"}</td>
							{names === undefined ? null : (
								<td>
									<button className={ui.link} onClick={() => onOpen?.(one.machine)} type="button">
										{names.get(one.machine) ?? one.machine}
									</button>
								</td>
							)}
							<td>
								<Badge tone={one.access === "public" ? "good" : "rest"}>{one.access}</Badge>
							</td>
							<td>
								{/^https?:\/\//.test(one.url) ? (
									<a className={ui.link} href={one.url} rel="noreferrer" target="_blank">
										{one.url}
									</a>
								) : (
									one.url
								)}
							</td>
							<td className={ui.muted}>{ago(one.createdAt)}</td>
							<td>
								<PortActs account={account} again={again} port={one} />
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

/** A private port is opened to anyone with one press: its address stays. */
function PortActs({
	account,
	port,
	again,
}: {
	readonly account: Account;
	readonly port: Port;
	readonly again: () => void;
}) {
	const { unpublish } = account.plain;
	const action = useAction(account);
	const change = useChange(account);
	const open = async () => {
		const body = { port: port.port, access: "public", ...(port.name === "" ? {} : { name: port.name }) };
		if (await change.run("port.publish", { machine: port.machine }, body)) again();
	};
	const close = async () => {
		const result = await action.run((ctx) => unpublish({ machine: port.machine, port: port.port }, ctx));
		if (result.kind === "done") again();
	};
	return (
		<span className={ui.actions}>
			{port.access === "private" ? (
				<Button density="compact" hierarchy="secondary" onClick={open} pending={change.pending}>
					Make public
				</Button>
			) : null}
			<Button density="compact" hierarchy="tertiary" onClick={close} pending={action.pending}>
				Unpublish
			</Button>
			<ErrorLine text={action.error ?? change.error} />
		</span>
	);
}

export function UsageTab({ account, org }: { readonly account: Account; readonly org: string }) {
	const { usage } = account.plain;
	const answer = useAnswer(account, org, (ctx) => usage({ org }, ctx));
	const now = answer.value;
	if (now === undefined) return <ErrorLine text={answer.error} />;
	const most = Math.max(...now.parts.map((part) => part.usd), 0);
	const day = (at: string) => (at === "" ? "–" : DAY.format(Date.parse(at)));
	return (
		<>
			<ErrorLine text={answer.error} />
			<Tiles
				tiles={[
					["This month", usd(now.costUSD), `${day(now.periodStart)} to ${day(now.periodEnd)}`],
					["Left of the allowance", usd(now.remainingUSD), `of ${usd(now.allowanceUSD)}`],
					["Machines", now.machines, `${now.running} running`],
					["Snapshots", now.snapshots, `${bytes(now.storedBytes)} stored`],
				]}
			/>
			<div className={ui.grid}>
				<Card name="cost" title="Cost by part">
					{now.parts.map((part) => (
						<div key={part.label}>
							<div className={ui.cardHead}>
								<span>{part.label}</span>
								<strong>{usd(part.usd)}</strong>
							</div>
							<span className={ui.barTrack}>
								<span style={{ inlineSize: `${(part.usd / most) * 100}%` }} />
							</span>
						</div>
					))}
				</Card>
				<Card title="Use">
					<Facts
						facts={[
							["vCPU hours", Math.round(now.vcpuHours).toLocaleString("en-US")],
							["Memory hours", `${Math.round(now.memGiBHours).toLocaleString("en-US")} GiB h`],
							["Traffic out", `${now.egressGiB.toFixed(1)} GiB`],
						]}
					/>
				</Card>
			</div>
			<PlanCard account={account} org={org} />
			<div className={ui.tableWrap}>
				<table className={ui.table} data-instabox-usage="">
					<thead>
						<tr>
							<th>Machine</th>
							<th data-number="">Cost</th>
							<th data-number="">Compute</th>
							<th data-number="">Disk</th>
							<th data-number="">Traffic</th>
							<th data-number="">Hours run</th>
						</tr>
					</thead>
					<tbody>
						{now.costs.map((one) => (
							<tr key={one.id}>
								<td>
									{one.name}
									{one.deleted ? <span className={ui.muted}> (deleted)</span> : null}
								</td>
								<td data-number="">{usd(one.usd)}</td>
								<td data-number="">{usd(one.computeUSD)}</td>
								<td data-number="">{usd(one.diskUSD)}</td>
								<td data-number="">{usd(one.egressUSD)}</td>
								<td data-number="">{(one.runningSeconds / 3600).toFixed(1)}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</>
	);
}

/** What the plan allows, and the workspace's own cap on what it spends. */
function PlanCard({ account, org }: { readonly account: Account; readonly org: string }) {
	const about = useRead(account, "org", { org });
	const { limits, tier } = about.value ?? {};
	const plan = record(limits);
	const cap = typeof plan.spendCapUSD === "number" ? String(plan.spendCapUSD) : "";
	return (
		<Card name="plan" title={`Plan${text(tier) === "" ? "" : `: ${text(tier)}`}`}>
			<Errors of={[about]} />
			{limits === undefined ? null : (
				<div className={ui.grid}>
					<Facts
						facts={[
							["Machines", `${number(plan.maxMachines)}, ${number(plan.maxRunning)} running at once`],
							["Largest machine", `${number(plan.maxVCPUs)} vCPU, ${number(plan.maxDiskGiB)} GiB disk`],
							["Snapshots", `${number(plan.maxSnapshots)}, ${number(plan.maxStoredGiB)} GiB stored`],
							["Included each month", usd(number(plan.monthlyCreditUSD))],
						]}
					/>
					<SpendCap account={account} again={about.again} cap={cap} key={cap} org={org} />
				</div>
			)}
		</Card>
	);
}

function SpendCap({
	account,
	org,
	cap,
	again,
}: {
	readonly account: Account;
	readonly org: string;
	readonly cap: string;
	readonly again: () => void;
}) {
	const change = useChange(account);
	const [typed, setTyped] = useState(cap);
	const save = async () => {
		if (await change.run("org.billing", { org }, { spendCapUSD: Number(typed) })) again();
	};
	return (
		<div>
			<form
				className={ui.form}
				onSubmit={(event) => {
					event.preventDefault();
					void save();
				}}
			>
				<Field label="Spend at most this much a month beyond what is included (USD)">
					<Input
						aria-label="Spend cap in dollars"
						inputMode="decimal"
						onChange={(event) => setTyped(event.currentTarget.value.replace(/[^\d.]/g, ""))}
						placeholder="No cap"
						value={typed}
					/>
				</Field>
				<Button
					disabled={typed === "" || typed === cap || Number.isNaN(Number(typed))}
					hierarchy="secondary"
					pending={change.pending}
					type="submit"
				>
					Save
				</Button>
			</form>
			<Errors of={[change]} />
		</div>
	);
}

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
