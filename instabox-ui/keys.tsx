// What may reach the workspace from outside: API keys, webhooks, identities, apps and sign-in sessions.

import { Button, Input } from "@earendil-works/elanor-react";
import { useState } from "react";
import { list, number, text } from "../shared/json.ts";
import { ago, Badge, Card, Empty, ui } from "../shared/ui.tsx";
import type { Account } from "./app.tsx";
import { words } from "./env-file.ts";
import { Check, Errors, Field, Once, Sure, Table, useChange, useRead } from "./parts.tsx";

type Props = { readonly account: Account; readonly org: string };

const SCOPES = [
	["machines:read", "Read machines"],
	["machines:write", "Change machines, run commands"],
	["machines:delete", "Delete machines"],
	["images:read", "Read snapshots"],
	["images:write", "Save snapshots"],
	["images:delete", "Delete snapshots"],
] as const;

const muted = (at: unknown, none = "–") => <span className={ui.muted}>{typeof at === "string" ? ago(at) : none}</span>;
const names = (value: unknown) => (Array.isArray(value) ? value.join(", ") : "");

export function KeysTab({ account, org }: Props) {
	const keys = useRead(account, "keys", { org });
	const sessions = useRead(account, "sessions", {});
	const grants = useRead(account, "grants", { org });
	const change = useChange(account);
	const [name, setName] = useState("");
	const [days, setDays] = useState("90");
	const [scopes, setScopes] = useState<readonly string[]>(["machines:read"]);
	const [made, setMade] = useState<string>();
	const create = async () => {
		const answer = await change.run(
			"key.create",
			{ org },
			{ name: name.trim(), scopes, expiresInDays: Number(days) },
		);
		if (answer === undefined) return;
		setMade(text(answer.key));
		setName("");
		keys.again();
	};
	const drop = async (what: "key" | "session" | "grant", id: string) => {
		if (what === "key" && (await change.run("key.delete", { org, key: id }, undefined, id))) keys.again();
		if (what === "session" && (await change.run("session.revoke", { session: id }, undefined, id))) sessions.again();
		if (what === "grant" && (await change.run("grant.revoke", { org, grant: id }, undefined, id))) grants.again();
	};
	return (
		<>
			<Errors of={[keys, change]} />
			{made === undefined ? null : <Once label="The new API key" onClose={() => setMade(undefined)} value={made} />}
			<Table
				columns={["Key", "Starts with", "May", "Last used", "Ends", "Actions"]}
				name="keys"
				none="No API keys."
				rows={
					keys.value === undefined
						? undefined
						: list(keys.value.keys).map((one) => {
								const id = text(one.id);
								return [
									id,
									text(one.name),
									<code key="prefix">{text(one.prefix)}…</code>,
									names(one.scopes) || "Everything in the workspace",
									muted(one.lastUsedAt, "Never"),
									typeof one.expiresAt === "string"
										? new Date(one.expiresAt).toLocaleDateString("en-US")
										: "Never",
									<Sure
										ask={`Revoke ${text(one.name)}?`}
										key="rm"
										label="Revoke"
										onYes={() => drop("key", id)}
									/>,
								];
							})
				}
			/>
			<Card name="new-key" title="New API key">
				<form
					className={ui.form}
					onSubmit={(event) => {
						event.preventDefault();
						void create();
					}}
				>
					<Field label="Name">
						<Input
							aria-label="Key name"
							onChange={(event) => setName(event.currentTarget.value)}
							placeholder="ci"
							value={name}
						/>
					</Field>
					<Field label="Ends after">
						<select className={ui.select} onChange={(event) => setDays(event.currentTarget.value)} value={days}>
							<option value="30">30 days</option>
							<option value="90">90 days</option>
							<option value="365">1 year</option>
							<option value="0">Never</option>
						</select>
					</Field>
					<div className={ui.checks}>
						{SCOPES.map(([scope, label]) => (
							<Check
								checked={scopes.includes(scope)}
								key={scope}
								label={label}
								onChange={(on) => setScopes(on ? [...scopes, scope] : scopes.filter((one) => one !== scope))}
							/>
						))}
					</div>
					<Button disabled={name.trim() === "" || scopes.length === 0} pending={change.pending} type="submit">
						Create key
					</Button>
				</form>
			</Card>
			{list(grants.value?.grants).length === 0 ? null : (
				<Card title="Apps with access">
					{list(grants.value?.grants).map((one) => (
						<div className={ui.cardHead} key={text(one.id)}>
							<span>
								{text((one.app as { name?: unknown } | undefined)?.name)} · {names(one.scopes)}
							</span>
							<Sure ask="Revoke its access?" label="Revoke" onYes={() => drop("grant", text(one.id))} />
						</div>
					))}
				</Card>
			)}
			{list(sessions.value?.sessions).length === 0 ? null : (
				<Card title="Signed-in devices">
					{list(sessions.value?.sessions).map((one) => (
						<div className={ui.cardHead} key={text(one.id)}>
							<span>
								{one.kind === "cli" ? "CLI" : "Browser"}
								<span className={ui.muted}>, last used {ago(text(one.lastUsedAt))}</span>
							</span>
							{one.current === true ? (
								<Badge tone="good">This sign-in</Badge>
							) : (
								<Sure ask="Sign it out?" label="Sign out" onYes={() => drop("session", text(one.id))} />
							)}
						</div>
					))}
				</Card>
			)}
		</>
	);
}

const EVENTS = [
	"sandbox.created",
	"sandbox.started",
	"sandbox.stopped",
	"sandbox.suspended",
	"sandbox.error",
	"sandbox.deleted",
	"snapshot.created",
	"snapshot.failed",
	"snapshot.deleted",
] as const;

export function WebhooksTab({ account, org }: Props) {
	const hooks = useRead(account, "webhooks", { org });
	const change = useChange(account);
	const [url, setUrl] = useState("");
	const [events, setEvents] = useState<readonly string[]>(["sandbox.error"]);
	const [made, setMade] = useState<string>();
	const [open, setOpen] = useState<string>();
	const create = async () => {
		const answer = await change.run("webhook.create", { org }, { url: url.trim(), events });
		if (answer === undefined) return;
		setMade(text(answer.secret));
		setUrl("");
		hooks.again();
	};
	const update = async (webhook: string, enabled: boolean) => {
		if (await change.run("webhook.update", { org, webhook }, { enabled })) hooks.again();
	};
	const rotate = async (webhook: string) => {
		const answer = await change.run("webhook.rotate", { org, webhook }, undefined, webhook);
		if (answer !== undefined) setMade(text(answer.secret));
	};
	const remove = async (webhook: string) => {
		if (await change.run("webhook.delete", { org, webhook }, undefined, webhook)) hooks.again();
	};
	return (
		<>
			<Errors of={[hooks, change]} />
			{made === undefined || made === "" ? null : (
				<Once label="The signing secret" onClose={() => setMade(undefined)} value={made} />
			)}
			<Table
				columns={["Address", "Events", "State", "Actions"]}
				name="webhooks"
				none="No webhooks. instabox can POST to your service when a machine or snapshot changes."
				rows={
					hooks.value === undefined
						? undefined
						: list(hooks.value.items).map((one) => {
								const id = text(one.id);
								return [
									id,
									<button
										className={ui.link}
										key="open"
										onClick={() => setOpen(open === id ? undefined : id)}
										type="button"
									>
										{text(one.url)}
									</button>,
									names(one.events),
									<Badge key="state" tone={one.disabledReason ? "bad" : one.enabled ? "good" : "rest"}>
										{one.disabledReason ? "Off, it kept failing" : one.enabled ? "On" : "Off"}
									</Badge>,
									<span className={ui.actions} key="acts">
										<Button
											density="compact"
											hierarchy="tertiary"
											onClick={() =>
												void change.run("webhook.test", { org, webhook: id }).then(() => setOpen(id))
											}
										>
											Test
										</Button>
										<Button
											density="compact"
											hierarchy="tertiary"
											onClick={() => update(id, one.enabled !== true)}
										>
											{one.enabled === true ? "Turn off" : "Turn on"}
										</Button>
										<Sure
											ask="The old secret stops working."
											label="New secret"
											onYes={() => rotate(id)}
											yes="Replace"
										/>
										<Sure ask="Delete this webhook?" label="Delete" onYes={() => remove(id)} />
									</span>,
								];
							})
				}
			/>
			{open === undefined ? null : <Deliveries account={account} org={org} webhook={open} />}
			<Card name="new-webhook" title="New webhook">
				<form
					className={ui.form}
					onSubmit={(event) => {
						event.preventDefault();
						void create();
					}}
				>
					<Field label="Address" wide>
						<Input
							aria-label="Webhook address"
							onChange={(event) => setUrl(event.currentTarget.value)}
							placeholder="https://"
							value={url}
						/>
					</Field>
					<div className={ui.checks}>
						{EVENTS.map((event) => (
							<Check
								checked={events.includes(event)}
								key={event}
								label={event}
								onChange={(on) => setEvents(on ? [...events, event] : events.filter((one) => one !== event))}
							/>
						))}
					</div>
					<Button
						disabled={!url.trim().startsWith("https://") || events.length === 0}
						pending={change.pending}
						type="submit"
					>
						Create webhook
					</Button>
				</form>
			</Card>
		</>
	);
}

function Deliveries({ account, org, webhook }: Props & { readonly webhook: string }) {
	const answer = useRead(account, "deliveries", { org, webhook }, { query: { limit: "25" } });
	const change = useChange(account);
	const retry = async (delivery: string) => {
		if (await change.run("delivery.retry", { org, webhook, delivery })) answer.again();
	};
	return (
		<Card
			aside={
				<Button density="compact" hierarchy="secondary" onClick={answer.again} pending={answer.pending}>
					Read again
				</Button>
			}
			title="Deliveries"
		>
			<Errors of={[answer, change]} />
			<Table
				columns={["Event", "State", { number: "Tries" }, "Answer", "When", "Actions"]}
				name="deliveries"
				none="Nothing was sent yet."
				rows={
					answer.value === undefined
						? undefined
						: list(answer.value.items).map((one) => [
								text(one.id),
								text(one.eventType),
								<Badge
									key="state"
									tone={one.state === "succeeded" ? "good" : one.state === "failed" ? "bad" : "busy"}
								>
									{text(one.state)}
								</Badge>,
								number(one.attempts),
								text(one.lastError) || number(one.lastStatus) || "–",
								muted(one.createdAt),
								one.retryable === true ? (
									<Button
										density="compact"
										hierarchy="tertiary"
										key="again"
										onClick={() => retry(text(one.id))}
									>
										Send again
									</Button>
								) : null,
							])
				}
			/>
		</Card>
	);
}

export function IdentitiesTab({ account, org }: Props) {
	const identities = useRead(account, "identities", { org });
	const change = useChange(account);
	const [name, setName] = useState("");
	const [audience, setAudience] = useState("");
	const [hosts, setHosts] = useState("");
	const save = async () => {
		const body = { audience: audience.trim(), hosts: words(hosts) };
		if ((await change.run("identity.set", { org, name: name.trim() }, body)) === undefined) return;
		setName("");
		setAudience("");
		setHosts("");
		identities.again();
	};
	const remove = async (one: string) => {
		if (await change.run("identity.delete", { org, name: one }, undefined, one)) identities.again();
	};
	return (
		<>
			<Errors of={[identities, change]} />
			<p className={ui.muted} style={{ margin: 0 }}>
				An identity proves to your own service which machine is calling: a short-lived signed token on its HTTPS
				requests to the hosts below. Pick it for a machine on the machine's Secrets view.
			</p>
			<Table
				columns={["Identity", "Audience", "Hosts", "Header", "Actions"]}
				name="identities"
				none="No identities yet."
				rows={
					identities.value === undefined
						? undefined
						: list(identities.value.items).map((one) => {
								const id = text(one.name);
								return [
									id,
									id,
									text(one.audience),
									names(one.hosts),
									text(one.header),
									<Sure ask={`Delete ${id}?`} key="rm" label="Delete" onYes={() => remove(id)} />,
								];
							})
				}
			/>
			<Card name="new-identity" title="Add or replace an identity">
				<form
					className={ui.form}
					onSubmit={(event) => {
						event.preventDefault();
						void save();
					}}
				>
					<Field label="Name">
						<Input
							aria-label="Identity name"
							onChange={(event) => setName(event.currentTarget.value)}
							value={name}
						/>
					</Field>
					<Field label="Audience">
						<Input
							aria-label="Audience"
							onChange={(event) => setAudience(event.currentTarget.value)}
							placeholder="https://deploy.example.com"
							value={audience}
						/>
					</Field>
					<Field label="Hosts">
						<Input
							aria-label="Identity hosts"
							onChange={(event) => setHosts(event.currentTarget.value)}
							placeholder="deploy.example.com"
							value={hosts}
						/>
					</Field>
					<Button
						disabled={name.trim() === "" || audience.trim() === "" || words(hosts).length === 0}
						pending={change.pending}
						type="submit"
					>
						Save identity
					</Button>
				</form>
			</Card>
		</>
	);
}

const CI_TONES: Readonly<Record<string, "good" | "bad" | "busy" | "rest">> = {
	success: "good",
	failure: "bad",
	failed: "bad",
	refused: "bad",
	waiting: "busy",
	starting: "busy",
	started: "busy",
};

export function CiTab({ account, org }: Props) {
	const jobs = useRead(account, "ci.jobs", { org }, { query: { limit: "50" }, everyMs: 20_000 });
	const stats = useRead(account, "ci.stats", { org });
	const days = list(stats.value?.perDay);
	const most = Math.max(1, ...days.map((day) => number(day.passed) + number(day.failed) + number(day.other)));
	const length = (from: unknown, to: unknown) => {
		const ms = Date.parse(text(to)) - Date.parse(text(from));
		return Number.isNaN(ms) ? "–" : `${Math.max(1, Math.round(ms / 1000))} s`;
	};
	return (
		<>
			<Errors of={[jobs, stats]} />
			{days.length === 0 ? null : (
				<Card
					aside={
						<span className={ui.muted}>
							{number(stats.value?.jobs)} jobs in {number(stats.value?.days)} days, {number(stats.value?.passed)}{" "}
							passed
						</span>
					}
					name="ci"
					title="GitHub Actions jobs a day"
				>
					<div className={ui.days}>
						{days.map((day) => {
							const passed = number(day.passed);
							const failed = number(day.failed);
							return (
								<div key={text(day.date)} title={`${text(day.date)}: ${passed} passed, ${failed} failed`}>
									<span data-part="failed" style={{ blockSize: `${(failed / most) * 100}%` }} />
									<span data-part="passed" style={{ blockSize: `${(passed / most) * 100}%` }} />
								</div>
							);
						})}
					</div>
					<div className={ui.actions}>
						<Badge tone="good">Passed</Badge>
						<Badge tone="bad">Failed</Badge>
						<span className={ui.muted}>
							{text(days[0]?.date)} to {text(days.at(-1)?.date)}
						</span>
					</div>
				</Card>
			)}
			<Table
				columns={["Job", "Repository", "Branch", "Size", "State", "Waited", "Ran", "Asked"]}
				name="ci"
				none={
					<>
						No jobs. Link GitHub on the instabox dashboard, then set <code>runs-on: instabox-medium</code>.
					</>
				}
				rows={
					jobs.value === undefined
						? undefined
						: list(jobs.value.jobs).map((one) => {
								const state = text(one.conclusion) || text(one.state);
								return [
									String(one.id),
									`${text(one.workflow)} / ${text(one.job)}`,
									text(one.repo),
									text(one.branch),
									text(one.size).replace("instabox-", ""),
									<Badge key="state" tone={CI_TONES[state] ?? "rest"}>
										{state}
										{text(one.reason) === "" ? "" : `: ${text(one.reason)}`}
									</Badge>,
									text(one.wait) || "–",
									length(one.startedAt, one.completedAt),
									muted(one.createdAt),
								];
							})
				}
			/>
		</>
	);
}

export function TeamTab({ account, org }: Props) {
	const members = useRead(account, "members", { org });
	const invites = useRead(account, "invites", { org });
	const about = useRead(account, "org", { org });
	const change = useChange(account);
	const [email, setEmail] = useState("");
	const [role, setRole] = useState("member");
	const invite = async () => {
		if ((await change.run("invite.create", { org }, { email: email.trim(), role })) === undefined) return;
		setEmail("");
		invites.again();
	};
	const setTheir = async (member: string, next: string) => {
		if (await change.run("member.role", { org, member }, { role: next })) members.again();
	};
	const remove = async (member: string) => {
		if (await change.run("member.remove", { org, member }, undefined, member)) members.again();
	};
	const open = list(invites.value?.invites).filter(
		(one) => one.redeemedAt === undefined && one.revokedAt === undefined,
	);
	if (about.value?.personal === true) return <Empty>This is your personal workspace: it has no other members.</Empty>;
	return (
		<>
			<Errors of={[members, change]} />
			<Table
				columns={["Member", "Email", "Role", "Joined", "Actions"]}
				name="members"
				none="No members."
				rows={
					members.value === undefined
						? undefined
						: list(members.value.members).map((one) => {
								const id = String(one.userId);
								const login = text(one.login);
								const owner = one.role === "owner";
								return [
									id,
									login,
									text(one.email) || "–",
									owner ? (
										"Owner"
									) : (
										<select
											aria-label={`Role of ${login}`}
											className={ui.select}
											key="role"
											onChange={(event) => void setTheir(id, event.currentTarget.value)}
											value={text(one.role)}
										>
											<option value="admin">Admin</option>
											<option value="member">Member</option>
										</select>
									),
									muted(one.createdAt),
									owner ? null : (
										<Sure ask={`Remove ${login}?`} key="rm" label="Remove" onYes={() => remove(id)} />
									),
								];
							})
				}
			/>
			<Card name="invites" title="Invites">
				<form
					className={ui.form}
					onSubmit={(event) => {
						event.preventDefault();
						void invite();
					}}
				>
					<Field label="Email">
						<Input
							aria-label="Email"
							onChange={(event) => setEmail(event.currentTarget.value)}
							type="email"
							value={email}
						/>
					</Field>
					<Field label="Role">
						<select className={ui.select} onChange={(event) => setRole(event.currentTarget.value)} value={role}>
							<option value="member">Member</option>
							<option value="admin">Admin</option>
						</select>
					</Field>
					<Button disabled={!email.includes("@")} hierarchy="secondary" pending={change.pending} type="submit">
						Send invite
					</Button>
				</form>
				{open.map((one) => {
					const id = text(one.id);
					return (
						<div className={ui.cardHead} key={id}>
							<span>
								{text(one.email) || "An invite code"}
								<span className={ui.muted}>
									, {text(one.role)}, sent {ago(text(one.createdAt))}
								</span>
							</span>
							<span className={ui.actions}>
								<Button
									density="compact"
									hierarchy="tertiary"
									onClick={() => change.run("invite.resend", { org, invite: id })}
								>
									Send again
								</Button>
								<Sure
									ask="Withdraw it?"
									label="Withdraw"
									onYes={async () => {
										if (await change.run("invite.revoke", { org, invite: id })) invites.again();
									}}
								/>
							</span>
						</div>
					);
				})}
			</Card>
		</>
	);
}
