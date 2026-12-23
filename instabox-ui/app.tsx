// The Instabox app: the account's sign-in and workspace, then a tab. The owner's alone; anyone else sees "Not available".

import { Button, SegmentedControl } from "@earendil-works/elanor-react";
import { type AppProps, ErrorLine, type Held, NotAvailable, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { Empty, Tabs, ui } from "../shared/ui.tsx";
import { useAnswer } from "../shared/use-answer.ts";
import { Commands } from "./commands.tsx";
import { Instabox } from "./contract.ts";
import { AccessTab, CiTab, IdentitiesTab, TeamTab, WebhooksTab } from "./keys.tsx";
import { MachinePage } from "./machine.tsx";
import { MachinesTab } from "./machines.tsx";
import { PARTS, type Spot, spotOf, TABS } from "./route.ts";
import { SecretsTab } from "./secrets.tsx";
import { SignInBanner, SignInPart } from "./sign-in.tsx";
import { PortsTab, SnapshotsTab, UsageTab } from "./tabs.tsx";

const READ = ["connection", "revision"] as const;
const NO_PARAMS = {};
/** The list is read again this often while the page shows: it wakes no machine. */
const FLEET_MS = 15_000;

export type Account = Held<typeof Instabox, typeof READ>;

/** `titled` false: in a window that names it already. */
export function InstaboxAppView({
	route,
	titled = true,
}: Pick<AppProps<Spot>, "route"> & { readonly titled?: boolean }) {
	const hold = useHeld(Instabox, NO_PARAMS, READ);
	switch (hold.kind) {
		case "loading":
			return <output className={ui.muted}>Loading Instabox…</output>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready":
			// Keyed by the sign-in: nothing read as one account shows as another's.
			return <Signed account={hold.held} key={hold.held.data.revision} route={route} titled={titled} />;
	}
}

function Signed({
	account,
	route,
	titled,
}: {
	readonly titled: boolean;
	readonly account: Account;
	readonly route: AppProps<Spot>["route"];
}) {
	const { who, fleet } = account.plain;
	const { connection } = account.data;
	const spot = route.value;
	const me = useAnswer(account, "who", (ctx) => who({}, ctx));
	const [picked, setPicked] = useState<string>();
	const orgs = me.value?.orgs;
	const org = orgs?.find(({ id }) => id === picked) ?? orgs?.[0];
	const needsFleet = spot.tab === "machines" || spot.tab === "ports" || spot.tab === "snapshots";
	const all = useAnswer(
		account,
		org === undefined || !needsFleet ? undefined : org.id,
		(ctx) => fleet({ org: org?.id ?? "" }, ctx),
		FLEET_MS,
	);
	const names = useMemo(() => new Map(all.value?.machines.map(({ id, name }) => [id, name])), [all.value]);
	const open = (machine: string) => route.go({ tab: "machines", machine, view: "overview" });
	/** A machine just made: the list is read again first, or its page would say it is gone. */
	const made = (machine: string) => {
		all.again();
		open(machine);
	};
	return (
		<main className={ui.app} data-instabox={connection.source}>
			<div className={ui.page}>
				<header className={ui.head}>
					{titled ? <h1>Instabox</h1> : <span />}
					<div className={ui.actions}>
						<span className={ui.muted}>{connection.source === "cli" ? me.value?.login : ""}</span>
						{orgs !== undefined && orgs.length > 1 ? (
							<select
								aria-label="Workspace"
								className={ui.select}
								onChange={(event) => setPicked(event.currentTarget.value)}
								value={org?.id}
							>
								{orgs.map(({ id, name }) => (
									<option key={id} value={id}>
										{name}
									</option>
								))}
							</select>
						) : null}
						<Button hierarchy="secondary" onClick={all.again} pending={all.pending}>
							Refresh
						</Button>
					</div>
				</header>
				{connection.source === "demo" ? <SignInBanner account={account} /> : null}
				<Tabs label="Instabox" onShow={(tab) => route.go(spotOf(tab))} shown={spot.tab} tabs={TABS} />
				<ErrorLine text={me.error ?? all.error} />
				{spot.tab === "workspace" && spot.part === "account" ? (
					<>
						<PartPicker part={spot.part} route={route} />
						<SignInPart account={account} login={me.value?.login ?? ""} />
					</>
				) : spot.tab === "commands" ? (
					<Commands account={account} />
				) : org === undefined ? (
					me.value === undefined ? null : (
						<Empty>This sign-in reaches no workspace.</Empty>
					)
				) : spot.tab === "workspace" ? (
					<>
						<PartPicker part={spot.part} route={route} />
						{spot.part === "team" ? (
							<TeamTab account={account} org={org.id} />
						) : spot.part === "access" ? (
							<AccessTab account={account} org={org.id} />
						) : spot.part === "webhooks" ? (
							<WebhooksTab account={account} org={org.id} />
						) : (
							<IdentitiesTab account={account} org={org.id} />
						)}
					</>
				) : spot.tab === "secrets" ? (
					<SecretsTab account={account} org={org.id} />
				) : spot.tab === "ci" ? (
					<CiTab account={account} org={org.id} />
				) : spot.tab === "usage" ? (
					<UsageTab account={account} org={org.id} />
				) : all.value === undefined ? null : spot.tab === "snapshots" ? (
					<SnapshotsTab account={account} names={names} onOpen={made} org={org.id} />
				) : spot.tab === "ports" ? (
					<PortsTab account={account} again={all.again} names={names} onOpen={open} ports={all.value.ports} />
				) : spot.machine === undefined ? (
					<MachinesTab
						account={account}
						again={all.again}
						fleet={all.value}
						onMade={made}
						onOpen={open}
						org={org.id}
					/>
				) : (
					<MachinePage
						account={account}
						again={all.again}
						fleet={all.value}
						key={spot.machine}
						machine={spot.machine}
						onShow={(next) => route.go(next)}
						org={org.id}
						view={spot.view}
					/>
				)}
			</div>
		</main>
	);
}

function PartPicker({
	part,
	route,
}: {
	readonly part: Extract<Spot, { tab: "workspace" }>["part"];
	readonly route: AppProps<Spot>["route"];
}) {
	return (
		<SegmentedControl.Root
			aria-label="Workspace"
			data-instabox-parts=""
			density="compact"
			onValueChange={([next]) => {
				const found = PARTS.find(([key]) => key === next)?.[0];
				if (found !== undefined) route.go({ tab: "workspace", part: found });
			}}
			value={[part]}
		>
			{PARTS.map(([key, label]) => (
				<SegmentedControl.Item key={key} value={key}>
					{label}
				</SegmentedControl.Item>
			))}
		</SegmentedControl.Root>
	);
}
