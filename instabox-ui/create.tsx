// New machine: from a template or a snapshot, at a size of the plan, with its limits, labels and Secrets.

import { Button, Input } from "@earendil-works/elanor-react";
import { SheetFrame } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { list, number, record, text } from "../shared/json.ts";
import { ui } from "../shared/ui.tsx";
import type { Account } from "./app.tsx";
import type { Snapshot } from "./contract.ts";
import { labelsIn, words } from "./env-file.ts";
import { Check, Errors, Field, useChange, useRead } from "./parts.tsx";

const PAUSE = [
	["1800", "30 minutes"],
	["900", "15 minutes"],
	["300", "5 minutes"],
	["0", "Never"],
] as const;

export function NewMachine({
	account,
	org,
	snapshot,
	onClose,
	onMade,
}: {
	readonly account: Account;
	readonly org: string;
	/** Made from this one instead of a template. */
	readonly snapshot?: Pick<Snapshot, "id" | "name">;
	readonly onClose: () => void;
	readonly onMade: (machine: string) => void;
}) {
	const templates = useRead(account, "templates", snapshot === undefined ? {} : undefined, { query: { orgId: org } });
	const about = useRead(account, "org", { org });
	const secrets = useRead(account, "secrets", { org });
	const create = useChange(account);
	const offered = list(templates.value?.templates).filter(
		(one) => one.hidden !== true && one.creatable !== false && one.latest !== false,
	);
	const sizes = list(about.value?.allowedSpecs).filter((one) => number(one.gpus) === 0);
	const [name, setName] = useState("");
	const [picked, setPicked] = useState<string>();
	const [size, setSize] = useState("");
	const [pause, setPause] = useState("1800");
	const [maxRun, setMaxRun] = useState("");
	const [deleteAfter, setDeleteAfter] = useState("");
	const [labels, setLabels] = useState("");
	const [allow, setAllow] = useState("");
	const [network, setNetwork] = useState("open");
	const [chosen, setChosen] = useState<readonly string[]>([]);
	const template =
		picked ??
		text(
			(offered.find((one) => one.id === "universal") ?? offered.find((one) => one.default === true) ?? offered[0])
				?.id,
		);
	const metadata = labelsIn(labels);
	const proxied = list(secrets.value?.items).filter((one) => one.delivery === "proxy");
	const submit = async () => {
		const [vcpus, memMiB] = size.split("/").map(Number);
		const answer = await create.run(
			"machine.create",
			{},
			{
				orgId: org,
				...(name.trim() === "" ? {} : { name: name.trim() }),
				...(snapshot === undefined ? { templateId: template } : { snapshotId: snapshot.id }),
				...(size === "" ? {} : { vcpus, memMiB }),
				autoSuspendAfterSeconds: Number(pause),
				...(maxRun === "" ? {} : { maxRunMinutes: Number(maxRun) }),
				...(deleteAfter === "" ? {} : { deleteAfterSeconds: Number(deleteAfter) * 3600 }),
				...(metadata === undefined || Object.keys(metadata).length === 0 ? {} : { metadata }),
				...(chosen.length === 0 ? {} : { secrets: chosen }),
				...(network === "open"
					? {}
					: {
							networkPolicy: {
								outbound: "restricted",
								...(network === "none" ? {} : { allowDomains: words(allow) }),
							},
						}),
			},
		);
		if (answer !== undefined) onMade(text(answer.machineId));
	};
	return (
		<SheetFrame
			onClose={onClose}
			title={snapshot === undefined ? "New machine" : `New machine from ${snapshot.name}`}
		>
			<form
				className={ui.form}
				data-instabox-new=""
				onSubmit={(event) => {
					event.preventDefault();
					void submit();
				}}
			>
				<Field label="Name" wide>
					<Input
						aria-label="Name"
						onChange={(event) => setName(event.currentTarget.value)}
						placeholder="Left empty, instabox picks one"
						value={name}
					/>
				</Field>
				{snapshot !== undefined ? null : (
					<Field label="Template" wide>
						<select
							className={ui.select}
							onChange={(event) => setPicked(event.currentTarget.value)}
							value={template}
						>
							{offered.map((one) => (
								<option key={text(one.id)} value={text(one.id)}>
									{text(one.id)}
									{text(one.description) === "" ? "" : `: ${text(one.description)}`}
								</option>
							))}
						</select>
					</Field>
				)}
				<Field label="Size">
					<select className={ui.select} onChange={(event) => setSize(event.currentTarget.value)} value={size}>
						<option value="">
							{snapshot === undefined ? "Default: 4 vCPU, 8 GiB" : "As the snapshot has it"}
						</option>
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
				<Field label="Pauses after idle">
					<select className={ui.select} onChange={(event) => setPause(event.currentTarget.value)} value={pause}>
						{PAUSE.map(([value, label]) => (
							<option key={value} value={value}>
								{label}
							</option>
						))}
					</select>
				</Field>
				<Field label="Pauses after running (minutes)">
					<Input
						aria-label="Longest run in minutes"
						inputMode="numeric"
						onChange={(event) => setMaxRun(event.currentTarget.value.replace(/\D/g, ""))}
						placeholder="No limit"
						value={maxRun}
					/>
				</Field>
				<Field label="Deletes itself after (hours)">
					<Input
						aria-label="Deletes itself after hours"
						inputMode="numeric"
						onChange={(event) => setDeleteAfter(event.currentTarget.value.replace(/\D/g, ""))}
						placeholder="Never"
						value={deleteAfter}
					/>
				</Field>
				<Field label="Labels" wide>
					<Input
						aria-label="Labels"
						onChange={(event) => setLabels(event.currentTarget.value)}
						placeholder="app=checkout team=product"
						value={labels}
					/>
				</Field>
				<NetworkFields allow={allow} network={network} onAllow={setAllow} onNetwork={setNetwork} />
				{proxied.length === 0 ? null : (
					<fieldset className={ui.checks} style={{ border: 0, margin: 0, padding: 0 }}>
						<legend className={ui.muted}>Secrets it may use</legend>
						{proxied.map((one) => {
							const secret = text(one.name);
							return (
								<Check
									checked={chosen.includes(secret)}
									key={secret}
									label={<code>{secret}</code>}
									onChange={(on) =>
										setChosen(on ? [...chosen, secret] : chosen.filter((each) => each !== secret))
									}
								/>
							);
						})}
					</fieldset>
				)}
				<Button
					disabled={metadata === undefined || (snapshot === undefined && template === "")}
					pending={create.pending}
					type="submit"
				>
					Create machine
				</Button>
				<Button hierarchy="tertiary" onClick={onClose} type="button">
					Cancel
				</Button>
				{metadata === undefined ? <span className={ui.muted}>A label is name=value.</span> : null}
			</form>
			<Errors of={[create, templates]} />
		</SheetFrame>
	);
}

/** Where a machine may connect to: anywhere, the listed domains, or nowhere. */
export function NetworkFields({
	network,
	allow,
	onNetwork,
	onAllow,
}: {
	readonly network: string;
	readonly allow: string;
	readonly onNetwork: (network: string) => void;
	readonly onAllow: (allow: string) => void;
}) {
	return (
		<>
			<Field label="May connect to">
				<select
					aria-label="May connect to"
					className={ui.select}
					onChange={(event) => onNetwork(event.currentTarget.value)}
					value={network}
				>
					<option value="open">Anywhere</option>
					<option value="listed">Only these domains</option>
					<option value="none">Nowhere</option>
				</select>
			</Field>
			{network !== "listed" ? null : (
				<Field label="Domains">
					<Input
						aria-label="Domains"
						onChange={(event) => onAllow(event.currentTarget.value)}
						placeholder="github.com registry.npmjs.org"
						value={allow}
					/>
				</Field>
			)}
		</>
	);
}

/** A machine's network policy as the fields have it. */
export function policyOf(json: unknown): { readonly network: string; readonly allow: string } {
	const { outbound, allowDomains } = record(json);
	if (outbound !== "restricted") return { network: "open", allow: "" };
	const domains = Array.isArray(allowDomains) ? allowDomains.join(" ") : "";
	return { network: domains === "" ? "none" : "listed", allow: domains };
}
