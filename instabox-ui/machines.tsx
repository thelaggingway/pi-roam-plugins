// The Machines tab: figures of the fleet, then the table with its filters, grouping and each machine's actions.

import { Button, SegmentedControl } from "@earendil-works/elanor-react";
import { SearchField } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { ago, Badge, Empty, Tiles, type Tone, ui, usd } from "../shared/ui.tsx";
import { Actions, Bulk } from "./actions.tsx";
import type { Account } from "./app.tsx";
import type { Fleet, Lifecycle, Machine } from "./contract.ts";
import { NewMachine } from "./create.tsx";
import { groupings, inState, SORTS, type Sort, STATES, type StateFilter, viewOf } from "./fleet-view.ts";

export const TONES: Readonly<Record<Lifecycle, Tone>> = {
	running: "good",
	paused: "warn",
	stopped: "rest",
	changing: "busy",
	error: "bad",
};
export const WORDS: Readonly<Record<Lifecycle, string>> = {
	running: "Running",
	paused: "Paused",
	stopped: "Stopped",
	changing: "Changing",
	error: "Error",
};
const FILTERS: Readonly<Record<StateFilter, string>> = {
	all: "All",
	running: "Running",
	paused: "Paused",
	stopped: "Stopped",
	problems: "Problems",
};

export function MachinesTab({
	account,
	fleet,
	org,
	onOpen,
	onMade,
	again,
}: {
	readonly account: Account;
	readonly fleet: Fleet;
	readonly org: string;
	readonly onOpen: (machine: string) => void;
	readonly onMade: (machine: string) => void;
	readonly again: () => void;
}) {
	const { machines } = fleet;
	const [query, setQuery] = useState("");
	const [state, setState] = useState<StateFilter>("all");
	const [sort, setSort] = useState<Sort>("state");
	const [group, setGroup] = useState("none");
	const costs = useMemo(() => new Map(fleet.costs.map(({ id, usd: cost }) => [id, cost])), [fleet.costs]);
	const offered = useMemo(() => groupings(machines), [machines]);
	const by = offered.includes(group) ? group : "none";
	const groups = useMemo(
		() => viewOf(machines, { query, state, sort, group: by }, costs),
		[machines, query, state, sort, by, costs],
	);
	const count = (of: StateFilter) => machines.filter((machine) => inState(machine, of)).length;
	const [making, setMaking] = useState(false);
	const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
	const mark = (id: string, on: boolean) => {
		const next = new Set(marked);
		if (on) next.add(id);
		else next.delete(id);
		setMarked(next);
	};
	const running = machines.filter(({ lifecycle }) => lifecycle === "running");
	return (
		<>
			<Tiles
				tiles={[
					["Machines", machines.length, `${running.length} running`],
					[
						"Running now",
						`${running.reduce((sum, one) => sum + one.vcpus, 0)} vCPU`,
						`${Math.round(running.reduce((sum, one) => sum + one.memMiB, 0) / 1024)} GiB memory`,
					],
					["Problems", count("problems"), count("problems") === 0 ? "nothing to look at" : "need a look"],
					["This month", usd(fleet.costs.reduce((sum, one) => sum + one.usd, 0)), "at list prices"],
				]}
			/>
			{making ? <NewMachine account={account} onClose={() => setMaking(false)} onMade={onMade} org={org} /> : null}
			<div className={ui.bar}>
				<div style={{ flex: "1 1 220px" }}>
					<SearchField
						autoFocus={false}
						onChange={setQuery}
						placeholder="Filter by name, label, problem…"
						value={query}
					/>
				</div>
				<SegmentedControl.Root
					aria-label="State"
					onValueChange={([next]) => setState((now) => STATES.find((one) => one === next) ?? now)}
					value={[state]}
				>
					{STATES.map((one) => (
						<SegmentedControl.Item key={one} value={one}>
							{FILTERS[one]} {count(one)}
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
				<select
					aria-label="Group"
					className={ui.select}
					data-instabox-group=""
					onChange={(event) => setGroup(event.currentTarget.value)}
					value={by}
				>
					{offered.map((one) => (
						<option key={one} value={one}>
							{one === "none" ? "No groups" : `Group by ${one.replace("label:", "")}`}
						</option>
					))}
				</select>
				<select
					aria-label="Order"
					className={ui.select}
					onChange={(event) => setSort(SORTS.find((one) => one === event.currentTarget.value) ?? "state")}
					value={sort}
				>
					{SORTS.map((one) => (
						<option key={one} value={one}>
							By {one}
						</option>
					))}
				</select>
				<Button density="compact" onClick={() => setMaking(true)}>
					New machine
				</Button>
			</div>
			<Bulk
				account={account}
				again={again}
				machines={machines.filter(({ id }) => marked.has(id))}
				onClear={() => setMarked(new Set())}
			/>
			{groups.every((one) => one.machines.length === 0) ? (
				<Empty>{machines.length === 0 ? "No machines in this workspace yet." : "No machine matches."}</Empty>
			) : (
				<div className={ui.tableWrap}>
					<table className={ui.table} data-instabox-machines="">
						<thead>
							<tr>
								<th aria-label="Mark" />
								<th>Machine</th>
								<th>State</th>
								<th>Problem</th>
								<th>Template</th>
								<th data-number="">vCPU</th>
								<th data-number="">Memory</th>
								<th data-number="">Disk</th>
								<th data-number="">This month</th>
								<th>Updated</th>
								<th>Actions</th>
							</tr>
						</thead>
						{groups.map(({ key, label, machines: rows }) => (
							<tbody key={key}>
								{label === "" ? null : (
									<tr className={ui.group}>
										<td colSpan={8}>
											{label} · {rows.length}
										</td>
										<td data-number="">
											{usd(rows.reduce((sum, one) => sum + (costs.get(one.id) ?? 0), 0))}
										</td>
										<td colSpan={2} />
									</tr>
								)}
								{rows.map((machine) => (
									<Row
										account={account}
										again={again}
										cost={costs.get(machine.id)}
										key={machine.id}
										machine={machine}
										marked={marked.has(machine.id)}
										onMark={mark}
										onOpen={onOpen}
									/>
								))}
							</tbody>
						))}
					</table>
				</div>
			)}
		</>
	);
}

function Row({
	account,
	machine,
	cost,
	marked,
	onMark,
	onOpen,
	again,
}: {
	readonly marked: boolean;
	readonly onMark: (machine: string, on: boolean) => void;
	readonly account: Account;
	readonly machine: Machine;
	readonly cost: number | undefined;
	readonly onOpen: (machine: string) => void;
	readonly again: () => void;
}) {
	const { id, name, lifecycle, problems, template, vcpus, memMiB, diskGiB, updatedAt } = machine;
	const [first] = problems;
	return (
		<tr data-instabox-machine={id}>
			<td>
				<input
					aria-label={`Mark ${name}`}
					checked={marked}
					onChange={(event) => onMark(id, event.currentTarget.checked)}
					type="checkbox"
				/>
			</td>
			<td>
				<button className={ui.link} onClick={() => onOpen(id)} type="button">
					{name}
				</button>
			</td>
			<td>
				<Badge tone={TONES[lifecycle]}>{WORDS[lifecycle]}</Badge>
			</td>
			<td>
				{first === undefined ? (
					<span className={ui.muted}>–</span>
				) : (
					<span title={problems.map(({ label, detail }) => `${label}: ${detail}`).join("\n")}>
						<Badge tone={first.severity >= 3 ? "bad" : "warn"}>
							{first.label}
							{problems.length > 1 ? ` +${problems.length - 1}` : ""}
						</Badge>
					</span>
				)}
			</td>
			<td>{template}</td>
			<td data-number="">{vcpus}</td>
			<td data-number="">{memMiB / 1024} GiB</td>
			<td data-number="">{diskGiB} GiB</td>
			<td data-number="">{cost === undefined ? "–" : usd(cost)}</td>
			<td className={ui.muted}>{ago(updatedAt)}</td>
			<td>
				<Actions account={account} machine={machine} onDone={again} />
			</td>
		</tr>
	);
}
