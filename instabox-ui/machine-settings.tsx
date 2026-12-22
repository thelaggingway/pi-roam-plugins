// A machine's settings: its name, labels, size, limits and network, how to reach it, a copy, and back to a snapshot.

import { Button, Input } from "@earendil-works/elanor-react";
import { useState } from "react";
import { list, number, text } from "../shared/json.ts";
import { ago, Card, Empty, Facts, ui } from "../shared/ui.tsx";
import { useAnswer } from "../shared/use-answer.ts";
import type { Account } from "./app.tsx";
import type { Machine } from "./contract.ts";
import { NetworkFields, policyOf } from "./create.tsx";
import { labelsIn, words } from "./env-file.ts";
import { Errors, Field, Once, Sure, Table, useChange, useRead } from "./parts.tsx";

type Props = {
	readonly account: Account;
	readonly org: string;
	readonly machine: Machine;
	readonly again: () => void;
	readonly onOpen: (machine: string) => void;
};

export function SettingsView(props: Props) {
	const { account, machine } = props;
	// Asked on its own: the list leaves the network policy out.
	const full = useRead(account, "machine.get", { machine: machine.id });
	return (
		<>
			{machine.self ? (
				<div className={ui.banner}>
					<span>
						<strong>Pi runs on this machine.</strong> What would stop it or cut its network can't be changed from
						here.
					</span>
				</div>
			) : null}
			<Errors of={[full]} />
			<div className={ui.grid}>
				<Naming {...props} />
				<Size {...props} />
				<Limits {...props} />
				{full.value === undefined ? null : (
					<Network
						{...props}
						key={JSON.stringify(full.value.networkPolicy ?? null)}
						policy={full.value.networkPolicy}
					/>
				)}
				<Copy {...props} />
				<Restore {...props} />
			</div>
		</>
	);
}

function Naming({ account, machine, again }: Props) {
	const change = useChange(account);
	const [name, setName] = useState(machine.name);
	const before = Object.entries(machine.labels)
		.map(([key, value]) => `${key}=${value}`)
		.join(" ");
	const [labels, setLabels] = useState(before);
	const metadata = labelsIn(labels);
	const save = async () => {
		const body = {
			...(name.trim() === machine.name ? {} : { name: name.trim() }),
			...(labels === before ? {} : { metadata }),
		};
		if (await change.run("machine.update", { machine: machine.id }, body)) again();
	};
	return (
		<Card name="naming" title="Name and labels">
			<Field label="Name">
				<Input aria-label="Machine name" onChange={(event) => setName(event.currentTarget.value)} value={name} />
			</Field>
			<Field label="Labels">
				<Input
					aria-label="Machine labels"
					onChange={(event) => setLabels(event.currentTarget.value)}
					placeholder="app=checkout"
					value={labels}
				/>
			</Field>
			<div className={ui.actions}>
				<Button
					disabled={
						name.trim() === "" || metadata === undefined || (name.trim() === machine.name && labels === before)
					}
					hierarchy="secondary"
					onClick={save}
					pending={change.pending}
				>
					Save
				</Button>
				{metadata === undefined ? <span className={ui.muted}>A label is name=value.</span> : null}
			</div>
			<Errors of={[change]} />
		</Card>
	);
}

function Size({ account, org, machine, again }: Props) {
	const about = useRead(account, "org", { org });
	const change = useChange(account);
	const now = `${machine.vcpus}/${machine.memMiB}`;
	const [size, setSize] = useState(now);
	const [disk, setDisk] = useState(String(machine.diskGiB));
	const running = machine.lifecycle === "running";
	const smaller = Number(disk) < machine.diskGiB;
	const resized = size !== now;
	// Growing the disk is done live; anything else needs the machine off for a moment.
	const restarts = running && (resized || smaller);
	const save = async () => {
		const [vcpus, memMiB] = size.split("/").map(Number);
		const body = {
			...(resized ? { vcpus, memMiB } : {}),
			...(Number(disk) === machine.diskGiB ? {} : { persistentDiskGiB: Number(disk) }),
			...(restarts ? { apply: "restart" } : {}),
		};
		if (await change.run("machine.update", { machine: machine.id }, body)) again();
	};
	const sizes = list(about.value?.allowedSpecs).filter((one) => number(one.gpus) === 0);
	const disabled = Number(disk) < 1 || (!resized && Number(disk) === machine.diskGiB) || (machine.self && restarts);
	return (
		<Card name="size" title="Size">
			<Field label="vCPU and memory">
				<select
					aria-label="vCPU and memory"
					className={ui.select}
					onChange={(event) => setSize(event.currentTarget.value)}
					value={size}
				>
					{sizes.some((one) => `${number(one.vcpus)}/${number(one.memMiB)}` === now) ? null : (
						<option value={now}>
							{machine.vcpus} vCPU, {machine.memMiB / 1024} GiB
						</option>
					)}
					{sizes.map((one) => {
						const value = `${number(one.vcpus)}/${number(one.memMiB)}`;
						return (
							<option key={value} value={value}>
								{number(one.vcpus)} vCPU, {number(one.memMiB) / 1024} GiB
							</option>
						);
					})}
				</select>
			</Field>
			<Field label="Disk (GiB)">
				<Input
					aria-label="Disk in GiB"
					inputMode="numeric"
					onChange={(event) => setDisk(event.currentTarget.value.replace(/\D/g, ""))}
					value={disk}
				/>
			</Field>
			{restarts ? (
				<Sure
					ask="It restarts: files stay, running programs end."
					disabled={disabled}
					label="Resize"
					onYes={save}
					yes="Restart and resize"
				/>
			) : (
				<Button disabled={disabled} hierarchy="secondary" onClick={save} pending={change.pending}>
					Resize
				</Button>
			)}
			<Errors of={[change, about]} />
		</Card>
	);
}

function Limits({ account, machine, again }: Props) {
	const change = useChange(account);
	const [minutes, setMinutes] = useState(machine.maxRunMinutes === null ? "" : String(machine.maxRunMinutes));
	const save = async () => {
		// -1 is the API's "no limit"; 0 would pause at once.
		const body = { maxRunMinutes: minutes === "" ? -1 : Math.max(1, Number(minutes)) };
		if (await change.run("machine.update", { machine: machine.id }, body)) again();
	};
	return (
		<Card name="limits" title="Longest run">
			<p className={ui.muted} style={{ margin: 0 }}>
				Pauses the machine this many minutes after it started, even while it works. Empty: no limit. Its idle pause
				is on the overview.
			</p>
			<div className={ui.form}>
				<Field label="Minutes">
					<Input
						aria-label="Longest run"
						inputMode="numeric"
						onChange={(event) => setMinutes(event.currentTarget.value.replace(/\D/g, ""))}
						placeholder="No limit"
						value={minutes}
					/>
				</Field>
				<Button disabled={machine.self} hierarchy="secondary" onClick={save} pending={change.pending}>
					Save
				</Button>
			</div>
			<Errors of={[change]} />
		</Card>
	);
}

function Network({ account, machine, again, policy }: Props & { readonly policy: unknown }) {
	const change = useChange(account);
	const before = policyOf(policy);
	const [network, setNetwork] = useState(before.network);
	const [allow, setAllow] = useState(before.allow);
	const save = async () => {
		const networkPolicy =
			network === "open"
				? { outbound: "open" }
				: { outbound: "restricted", allowDomains: network === "none" ? [] : words(allow) };
		if (await change.run("machine.update", { machine: machine.id }, { networkPolicy })) again();
	};
	return (
		<Card name="network" title="Network">
			<p className={ui.muted} style={{ margin: 0 }}>
				Where programs on it may connect to. SSH, commands and published ports keep working.
			</p>
			<div className={ui.form}>
				<NetworkFields allow={allow} network={network} onAllow={setAllow} onNetwork={setNetwork} />
				<Button
					disabled={machine.self || (network === "listed" && words(allow).length === 0)}
					hierarchy="secondary"
					onClick={save}
					pending={change.pending}
				>
					Save
				</Button>
			</div>
			<Errors of={[change]} />
		</Card>
	);
}

function Copy({ account, machine, again, onOpen }: Props) {
	const change = useChange(account);
	const [name, setName] = useState(`${machine.name}-copy`);
	const fork = async () => {
		const answer = await change.run("machine.fork", { machine: machine.id }, { name: name.trim() });
		if (answer === undefined) return;
		again();
		onOpen(text(answer.machineId));
	};
	return (
		<Card name="fork" title="Copy this machine">
			<p className={ui.muted} style={{ margin: 0 }}>
				A new machine with a copy of its disks, started fresh. Running programs don't come along. It costs as any
				machine does.
			</p>
			<div className={ui.form}>
				<Field label="The copy's name">
					<Input
						aria-label="The copy's name"
						onChange={(event) => setName(event.currentTarget.value)}
						value={name}
					/>
				</Field>
				<Button disabled={name.trim() === ""} hierarchy="secondary" onClick={fork} pending={change.pending}>
					Copy
				</Button>
			</div>
			<Errors of={[change]} />
		</Card>
	);
}

function Restore({ account, org, machine, again }: Props) {
	const { snapshots } = account.plain;
	const answer = useAnswer(account, org, (ctx) => snapshots({ org }, ctx));
	const change = useChange(account);
	const [picked, setPicked] = useState("");
	const ready = answer.value?.snapshots.filter((one) => one.status === "ready") ?? [];
	const own = ready.filter((one) => one.machine === machine.id);
	const restore = async () => {
		const id = machine.id;
		if (await change.run("machine.restore", { machine: id }, { snapshotId: picked }, id)) again();
	};
	return (
		<Card name="restore" title="Go back to a snapshot">
			<p className={ui.muted} style={{ margin: 0 }}>
				Puts its disks back in place: same ID, name and addresses. Everything written since the snapshot is lost.
			</p>
			{ready.length === 0 ? (
				<Empty>No snapshot to go back to.</Empty>
			) : (
				<div className={ui.form}>
					<Field label="Snapshot">
						<select
							className={ui.select}
							onChange={(event) => setPicked(event.currentTarget.value)}
							value={picked}
						>
							<option value="">Pick one</option>
							{[...own, ...ready.filter((one) => one.machine !== machine.id)].map((one) => (
								<option key={one.id} value={one.id}>
									{one.name}, {ago(one.createdAt)}
									{one.machine === machine.id ? "" : " (another machine's)"}
								</option>
							))}
						</select>
					</Field>
					<Sure
						ask="What was written since is lost."
						disabled={picked === "" || machine.self}
						label="Restore"
						onYes={restore}
						yes="Restore it"
					/>
				</div>
			)}
			<Errors of={[change, answer]} />
		</Card>
	);
}

/** How to reach a machine from outside: an SSH command with its token, and its published ports. */
export function AccessView({
	account,
	machine: { id },
	again,
	children,
}: Pick<Props, "account" | "machine" | "again"> & { readonly children: React.ReactNode }) {
	const info = useRead(account, "machine.connection", { machine: id });
	const tokens = useRead(account, "machine.ssh", { machine: id });
	const change = useChange(account);
	const [made, setMade] = useState<{ readonly label: string; readonly value: string }>();
	const [ttl, setTtl] = useState("604800");
	const [port, setPort] = useState("");
	const [name, setName] = useState("");
	const [access, setAccess] = useState("public");
	const makeSsh = async () => {
		const body = ttl === "0" ? { noExpiry: true } : { ttlSeconds: Number(ttl) };
		const answer = await change.run("ssh.create", { machine: id }, body);
		if (answer === undefined) return;
		setMade({ label: "The SSH command", value: text(answer.command) });
		tokens.again();
	};
	const publish = async () => {
		const body = { port: Number(port), access, ...(name.trim() === "" ? {} : { name: name.trim() }) };
		const answer = await change.run("port.publish", { machine: id }, body);
		if (answer === undefined) return;
		if (text(answer.tokenUrl) !== "") setMade({ label: "The private link", value: text(answer.tokenUrl) });
		setPort("");
		setName("");
		again();
	};
	const live = list(tokens.value?.tokens).filter((one) => one.revokedAt === undefined);
	return (
		<>
			<Errors of={[change, tokens, info]} />
			{made === undefined ? null : <Once {...made} onClose={() => setMade(undefined)} />}
			<Card name="ssh" title="SSH">
				<Facts
					facts={[
						["Host", text(info.value?.host) || "–"],
						["User", text(info.value?.username) || "–"],
						["With the CLI", <code key="cli">instabox ssh {id}</code>],
					]}
				/>
				<div className={ui.form}>
					<Field label="A plain ssh command, working for">
						<select className={ui.select} onChange={(event) => setTtl(event.currentTarget.value)} value={ttl}>
							<option value="3600">1 hour</option>
							<option value="86400">1 day</option>
							<option value="604800">7 days</option>
							<option value="2592000">30 days</option>
							<option value="0">Until revoked</option>
						</select>
					</Field>
					<Button hierarchy="secondary" onClick={makeSsh} pending={change.pending}>
						Make command
					</Button>
				</div>
				<Table
					columns={["Command", "Made", "Ends", "Actions"]}
					name="ssh"
					none="No SSH command was made for this machine."
					rows={
						tokens.value === undefined
							? undefined
							: live.map((one) => [
									text(one.id),
									text(one.name),
									ago(text(one.createdAt)),
									text(one.expiresAt) === "" ? "Never" : new Date(text(one.expiresAt)).toLocaleString("en-US"),
									<Sure
										ask="It stops working at once."
										key="rm"
										label="Revoke"
										onYes={async () => {
											if (await change.run("ssh.revoke", { machine: id, token: text(one.id) }))
												tokens.again();
										}}
									/>,
								])
					}
				/>
			</Card>
			<Card name="publish" title="Publish a port">
				<form
					className={ui.form}
					onSubmit={(event) => {
						event.preventDefault();
						void publish();
					}}
				>
					<Field label="Port">
						<Input
							aria-label="Port"
							inputMode="numeric"
							onChange={(event) => setPort(event.currentTarget.value.replace(/\D/g, ""))}
							placeholder="3000"
							value={port}
						/>
					</Field>
					<Field label="Name">
						<Input aria-label="Port name" onChange={(event) => setName(event.currentTarget.value)} value={name} />
					</Field>
					<Field label="Who can open it">
						<select
							className={ui.select}
							onChange={(event) => setAccess(event.currentTarget.value)}
							value={access}
						>
							<option value="public">Anyone with the address</option>
							<option value="private">Only with a secret link</option>
						</select>
					</Field>
					<Button
						disabled={Number(port) < 1 || Number(port) > 65_535}
						hierarchy="secondary"
						pending={change.pending}
						type="submit"
					>
						Publish
					</Button>
				</form>
				{children}
			</Card>
		</>
	);
}
