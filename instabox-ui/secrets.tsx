// Secrets: the workspace's named values, and which of them a machine gets. A value goes to the API and is never read
// back: the API answers names, hosts and sizes alone.

import { Button, Input, SegmentedControl } from "@earendil-works/elanor-react";
import { SheetFrame } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type Json, list, number, record, text } from "../shared/json.ts";
import { ago, Badge, bytes, Card, Empty, ui } from "../shared/ui.tsx";
import type { Account } from "./app.tsx";
import { AI_HOSTS, readEnv, words } from "./env-file.ts";
import { Check, Errors, Field, Sure, Table, useChange, useRead } from "./parts.tsx";

type Delivery = "proxy" | "env";

export function SecretsTab({ account, org }: { readonly account: Account; readonly org: string }) {
	const secrets = useRead(account, "secrets", { org });
	const vault = useRead(account, "vault", {});
	const remove = useChange(account);
	const [editing, setEditing] = useState<Json>();
	const rows = secrets.value === undefined ? undefined : list(secrets.value.items);
	const legacy = list(vault.value?.items);
	const drop = async (name: string) => {
		if (await remove.run("secret.delete", { org, name }, undefined, name)) secrets.again();
	};
	const dropLegacy = async (name: string) => {
		if (await remove.run("vault.delete", { name }, undefined, name)) vault.again();
	};
	return (
		<>
			<Errors of={[secrets, remove]} />
			<Table
				columns={["Secret", "Delivery", "Hosts", { number: "Size" }, "Changed", "Actions"]}
				name="secrets"
				none="No secrets yet. Add one below, then pick it for a machine."
				rows={rows?.map((one) => {
					const name = text(one.name);
					return [
						name,
						<code key="name">{name}</code>,
						one.delivery === "env" ? "Real value in the machine" : "Placeholder, swapped by the proxy",
						(one.hosts as string[] | undefined)?.join(", ") || "–",
						bytes(number(one.size)),
						<span className={ui.muted} key="at">
							{ago(text(one.updatedAt))}
						</span>,
						<span className={ui.actions} key="acts">
							<Button density="compact" hierarchy="secondary" onClick={() => setEditing(one)}>
								Edit
							</Button>
							<Sure ask={`Delete ${name}?`} label="Delete" onYes={() => drop(name)} />
						</span>,
					];
				})}
			/>
			{editing === undefined ? null : (
				<SheetFrame onClose={() => setEditing(undefined)} title={`Edit ${text(editing.name)}`}>
					<OneSecret
						account={account}
						edited={editing}
						onSaved={() => {
							setEditing(undefined);
							secrets.again();
						}}
						org={org}
					/>
				</SheetFrame>
			)}
			<div className={ui.grid}>
				<OneSecret account={account} onSaved={secrets.again} org={org} />
				<ManySecrets account={account} onSaved={secrets.again} org={org} />
			</div>
			{legacy.length === 0 ? null : (
				<Card title="Vault (the older store)">
					<Table
						columns={["Item", "Kind", { number: "Machines" }, "Actions"]}
						name="vault"
						none=""
						rows={legacy.map((one) => {
							const name = text(one.name);
							return [
								name,
								name,
								text(one.path) || text(one.kind),
								number(one.machines),
								<Sure ask={`Delete ${name}?`} key="rm" label="Delete" onYes={() => dropLegacy(name)} />,
							];
						})}
					/>
				</Card>
			)}
		</>
	);
}

type FormProps = { readonly account: Account; readonly org: string; readonly onSaved: () => void };

/** Adds a secret, or replaces `edited`: its name stays, its hosts and delivery stand as they are until changed. */
function OneSecret({ account, org, onSaved, edited }: FormProps & { readonly edited?: Json }) {
	const save = useChange(account);
	const [name, setName] = useState(text(edited?.name));
	const [value, setValue] = useState("");
	const [delivery, setDelivery] = useState<Delivery>(edited?.delivery === "env" ? "env" : "proxy");
	const [hosts, setHosts] = useState(Array.isArray(edited?.hosts) ? edited.hosts.join(", ") : "");
	const submit = async () => {
		const sent = value;
		// Out of the page at once, saved or not.
		setValue("");
		const body = { value: sent, delivery, ...(delivery === "proxy" ? { hosts: words(hosts) } : {}) };
		if ((await save.run("secret.set", { org, name: name.trim() }, body)) === undefined) return;
		setName("");
		onSaved();
	};
	const form = (
		<>
			<form
				className={ui.form}
				onSubmit={(event) => {
					event.preventDefault();
					void submit();
				}}
			>
				<Field label="Name">
					<Input
						aria-label="Secret name"
						disabled={edited !== undefined}
						onChange={(event) => setName(event.currentTarget.value)}
						placeholder="OPENAI_API_KEY"
						value={name}
					/>
				</Field>
				<Field label="Value">
					<Input
						aria-label="Secret value"
						autoComplete="off"
						onChange={(event) => setValue(event.currentTarget.value)}
						type="password"
						value={value}
					/>
				</Field>
				<DeliveryFields delivery={delivery} hosts={hosts} onDelivery={setDelivery} onHosts={setHosts} />
				<Button
					disabled={name.trim() === "" || value === "" || (delivery === "proxy" && words(hosts).length === 0)}
					pending={save.pending}
					type="submit"
				>
					{edited === undefined ? "Save secret" : "Save changes"}
				</Button>
			</form>
			<Errors of={[save]} />
		</>
	);
	return edited === undefined ? (
		<Card name="secret" title="Add a secret">
			{form}
		</Card>
	) : (
		<div className={ui.card} data-instabox-edit="">
			<p className={ui.muted} style={{ margin: 0 }}>
				instabox never shows a saved value, to anyone, and changes a secret as a whole: type its value again, or a
				new one. Refresh now on a machine's Secrets view brings the change to it at once.
			</p>
			{form}
		</div>
	);
}

function DeliveryFields({
	delivery,
	hosts,
	onDelivery,
	onHosts,
}: {
	readonly delivery: Delivery;
	readonly hosts: string;
	readonly onDelivery: (delivery: Delivery) => void;
	readonly onHosts: (hosts: string) => void;
}) {
	return (
		<>
			<div style={{ flexBasis: "100%" }}>
				<SegmentedControl.Root
					aria-label="Delivery"
					density="compact"
					onValueChange={([next]) => onDelivery(next === "env" ? "env" : "proxy")}
					value={[delivery]}
				>
					<SegmentedControl.Item value="proxy">Only to its hosts</SegmentedControl.Item>
					<SegmentedControl.Item value="env">As an environment variable</SegmentedControl.Item>
				</SegmentedControl.Root>
				<p className={ui.muted} style={{ margin: "6px 0 0" }}>
					{delivery === "proxy"
						? "The machine sees a placeholder. The real value is put in on the way out, in HTTPS headers to these hosts."
						: "The real value is in the machine, where every program there can read it."}
				</p>
			</div>
			{delivery === "env" ? null : (
				<Field label="Hosts" wide>
					<Input
						aria-label="Hosts"
						onChange={(event) => onHosts(event.currentTarget.value)}
						placeholder="api.example.com"
						value={hosts}
					/>
					<span className={ui.actions}>
						{Object.entries(AI_HOSTS).map(([label, host]) => (
							<button
								className={ui.link}
								key={host}
								onClick={() => onHosts(words(`${hosts} ${host}`).join(", "))}
								type="button"
							>
								{label}
							</button>
						))}
					</span>
				</Field>
			)}
		</>
	);
}

function ManySecrets({ account, org, onSaved }: FormProps) {
	const save = useChange(account);
	const [file, setFile] = useState("");
	const [delivery, setDelivery] = useState<Delivery>("proxy");
	const [hosts, setHosts] = useState("");
	const { values, bad } = readEnv(file);
	const names = Object.keys(values);
	const submit = async () => {
		setFile("");
		const body = { values, delivery, ...(delivery === "proxy" ? { hosts: words(hosts) } : {}) };
		if ((await save.run("secret.import", { org }, body)) !== undefined) onSaved();
	};
	return (
		<Card name="import" title="Import a .env file">
			<form
				className={ui.form}
				onSubmit={(event) => {
					event.preventDefault();
					void submit();
				}}
			>
				<Field label="Its contents" wide>
					<textarea
						aria-label=".env contents"
						autoComplete="off"
						className={ui.area}
						onChange={(event) => setFile(event.currentTarget.value)}
						placeholder="NAME=value"
						rows={4}
						spellCheck={false}
						value={file}
					/>
				</Field>
				<DeliveryFields delivery={delivery} hosts={hosts} onDelivery={setDelivery} onHosts={setHosts} />
				<Button
					disabled={names.length === 0 || bad.length > 0 || (delivery === "proxy" && words(hosts).length === 0)}
					hierarchy="secondary"
					pending={save.pending}
					type="submit"
				>
					{names.length === 0 ? "Import" : `Import ${names.length}`}
				</Button>
				<span className={ui.muted}>
					{bad.length > 0 ? `Line ${bad.join(", ")} is no NAME=value.` : names.join(", ")}
				</span>
			</form>
			<Errors of={[save]} />
		</Card>
	);
}

/** Which of the workspace's Secrets and identities `machine` gets. */
export function MachineSecrets({
	account,
	org,
	machine,
}: {
	readonly account: Account;
	readonly org: string;
	readonly machine: string;
}) {
	const known = useRead(account, "secrets", { org });
	const chosen = useRead(account, "machine.secrets", { machine });
	const names = useRead(account, "identities", { org });
	const attached = useRead(account, "machine.identities", { machine });
	const change = useChange(account);
	const items = list(known.value?.items);
	const { secrets, envSecrets, usage, proxy, guest } = chosen.value ?? {};
	const all = secrets === "all";
	const picked = new Set(Array.isArray(secrets) ? (secrets as string[]) : []);
	const inEnv = new Set(Array.isArray(envSecrets) ? (envSecrets as string[]) : []);
	const used = new Map(list(usage).map((one) => [text(one.name), number(one.requests)]));
	const set = async (body: unknown) => {
		if (await change.run("machine.secrets.set", { machine }, body)) chosen.again();
	};
	const toggled = (from: ReadonlySet<string>, name: string, on: boolean) =>
		on ? [...from, name] : [...from].filter((one) => one !== name);
	const push = async () => {
		if (await change.run("machine.secrets.push", { machine })) chosen.again();
	};
	const identities = Array.isArray(attached.value?.identities) ? (attached.value.identities as string[]) : [];
	const attach = async (name: string, on: boolean) => {
		const next = toggled(new Set(identities), name, on);
		if (await change.run("machine.identities.set", { machine }, { identities: next })) attached.again();
	};
	const state = (value: unknown) => text(record(value).state) || "–";
	return (
		<>
			<Errors of={[known, chosen, change]} />
			<Card
				aside={
					<Button density="compact" hierarchy="secondary" onClick={push} pending={change.pending}>
						Refresh now
					</Button>
				}
				name="machine-secrets"
				title="Secrets this machine gets"
			>
				{known.value === undefined || chosen.value === undefined ? null : items.length === 0 ? (
					<Empty>The workspace has no secrets yet.</Empty>
				) : (
					<>
						<Check
							checked={all}
							disabled={change.pending}
							label="Every secret sent only to its hosts, new ones too"
							onChange={(on) => void set({ secrets: on ? "all" : [] })}
						/>
						<Table
							columns={["Secret", "Goes to", { number: "Requests" }]}
							name="machine-secrets"
							none=""
							rows={items.map((one) => {
								const name = text(one.name);
								const env = one.delivery === "env";
								return [
									name,
									<Check
										checked={env ? inEnv.has(name) : all || picked.has(name)}
										disabled={change.pending || (!env && all)}
										key="pick"
										label={<code>{name}</code>}
										onChange={(on) =>
											void set(
												env
													? { envSecrets: toggled(inEnv, name, on) }
													: { secrets: toggled(picked, name, on) },
											)
										}
									/>,
									env ? "The machine's environment" : (one.hosts as string[] | undefined)?.join(", "),
									used.get(name) ?? "–",
								];
							})}
						/>
						<p className={ui.muted} style={{ margin: 0 }}>
							Proxy: {state(proxy)}. Environment: {state(guest)}. A program already running keeps the values it
							started with.
						</p>
					</>
				)}
			</Card>
			{list(names.value?.items).length === 0 ? null : (
				<Card title="Identities">
					<p className={ui.muted} style={{ margin: 0 }}>
						A signed token added to the machine's requests to an identity's hosts, so your service knows which
						machine calls.
					</p>
					{list(names.value?.items).map((one) => {
						const name = text(one.name);
						return (
							<Check
								checked={identities.includes(name)}
								disabled={change.pending}
								key={name}
								label={name}
								onChange={(on) => void attach(name, on)}
							/>
						);
					})}
					<Badge tone={attached.value?.state === "active" ? "good" : "rest"}>{text(attached.value?.state)}</Badge>
				</Card>
			)}
		</>
	);
}
