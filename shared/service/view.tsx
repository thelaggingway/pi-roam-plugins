// A service's app: its views as tabs, its connection the last. The owner's alone.

import { Button, Input } from "@earendil-works/elanor-react";
import { type AppProps, ErrorLine, type Held, NotAvailable, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import { Badge, Card, Facts, Tabs, ui } from "../ui.tsx";
import type { ServiceNames } from "./contract.ts";
import { CONNECTION, type Spot, type Views } from "./route.ts";

const READ = ["connection", "revision"] as const;
const NO_PARAMS = {};

export type HeldService = Held<ServiceNames["Service"], typeof READ>;

/** `titled` false: in a window that names it already. `draw` draws each view but the connection. */
export function ServiceView({
	names: { Service, title },
	views,
	route,
	draw,
	titled = true,
}: {
	readonly names: ServiceNames;
	readonly views: Views;
	readonly route: AppProps<Spot>["route"];
	readonly draw: (view: string, service: HeldService) => ReactNode;
	readonly titled?: boolean;
}) {
	const hold = useHeld(Service, NO_PARAMS, READ);
	switch (hold.kind) {
		case "loading":
			return <output className={ui.muted}>Loading {title}…</output>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready": {
			const service = hold.held;
			const { mode } = service.data.connection;
			const { view } = route.value;
			return (
				// Keyed by the connection: what one account answered never shows as another's.
				<main
					className={ui.app}
					data-service={title.toLowerCase()}
					data-service-mode={mode}
					key={service.data.revision}
				>
					<div className={ui.page}>
						{titled ? (
							<header className={ui.head}>
								<h1>{title}</h1>
							</header>
						) : null}
						{mode === "demo" ? (
							<div className={ui.banner} data-service-demo="">
								<span>
									<strong>Demo data.</strong> {title} has no key yet, so nothing here is yours and nothing is
									sent.
								</span>
								<Button hierarchy="secondary" onClick={() => route.go({ view: CONNECTION[0] })}>
									Connect {title}
								</Button>
							</div>
						) : null}
						<Tabs label={title} onShow={(next) => route.go({ view: next })} shown={view} tabs={views} />
						{view === CONNECTION[0] ? <Connection service={service} title={title} /> : draw(view, service)}
					</div>
				</main>
			);
		}
	}
}

/** Standalone settings panel for `KeyKind` in Global Settings (reuses the same Connection card). */
export function ServiceConnectionSettings({ names: { Service, title } }: { readonly names: ServiceNames }) {
	const hold = useHeld(Service, NO_PARAMS, READ);
	if (hold.kind === "loading") return null;
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	return <Connection key={hold.held.data.revision} service={hold.held} title={title} />;
}

function Connection({ service, title }: { readonly service: HeldService; readonly title: string }) {
	const { connect, disconnect } = service.plain;
	const { base, mode } = service.data.connection;
	const save = useAction(service);
	const drop = useAction(service);
	const [address, setAddress] = useState(base);
	const [key, setKey] = useState("");
	const submit = async () => {
		const sent = key.trim();
		setKey("");
		await save.run((ctx) => connect({ base: address, ...(sent === "" ? {} : { key: sent }) }, ctx));
	};
	return (
		<Card
			aside={<Badge tone={mode === "live" ? "good" : "warn"}>{mode === "live" ? "Connected" : "Demo"}</Badge>}
			name="connection"
			title={`${title} connection`}
		>
			<Facts
				facts={[
					["Address", base || "Not set"],
					["Key", mode === "live" ? "Kept in Pi's vault" : "None"],
				]}
			/>
			<form
				className={ui.form}
				onSubmit={(event) => {
					event.preventDefault();
					void submit();
				}}
			>
				<div className={ui.field}>
					<span aria-hidden>API address</span>
					<Input
						aria-label="API address"
						data-service-base=""
						onChange={(event) => setAddress(event.currentTarget.value)}
						placeholder="https://"
						type="url"
						value={address}
					/>
				</div>
				<div className={ui.field}>
					<span aria-hidden>API key</span>
					<Input
						aria-label="API key"
						autoComplete="off"
						data-service-key=""
						onChange={(event) => setKey(event.currentTarget.value)}
						placeholder={mode === "live" ? "Unchanged" : ""}
						type="password"
						value={key}
					/>
				</div>
				<Button disabled={address === "" || (key === "" && mode === "demo")} pending={save.pending} type="submit">
					Save
				</Button>
				{mode === "live" ? (
					<Button hierarchy="secondary" onClick={() => drop.run((ctx) => disconnect(ctx))} pending={drop.pending}>
						Disconnect
					</Button>
				) : null}
			</form>
			<ErrorLine text={save.error ?? drop.error} />
			<p className={ui.muted} style={{ margin: 0 }}>
				The key is kept encrypted in Pi's vault and used on Pi's server alone: no page can read it back.
			</p>
		</Card>
	);
}
