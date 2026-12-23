// Signing in: the instabox CLI's device code, asked for with one press. The page shows where to enter it; the CLI on
// Pi's server waits, then keeps the sign-in as it does in a terminal.

import { Button } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { Card, Facts, ui } from "../shared/ui.tsx";
import type { Account } from "./app.tsx";
import { Instabox } from "./contract.ts";
import { Sure } from "./parts.tsx";

/** Shown signed out, over the invented account. */
export function SignInBanner({ account }: { readonly account: Account }) {
	const { signIn, cancelSignIn } = account.plain;
	const hold = useHeld(Instabox, {}, ["login"]);
	const action = useAction(account);
	const [copied, setCopied] = useState(false);
	if (hold.kind !== "ready") return hold.kind === "failed" ? <ErrorLine text={hold.error} /> : null;
	const { login } = hold.held.data;
	return (
		<section className={ui.banner} data-instabox-demo="" data-instabox-login={login.state}>
			{login.state === "waiting" ? (
				<>
					<span>
						Open the page and enter <strong className={ui.deviceCode}>{login.code}</strong> to sign in. It lasts 5
						minutes.
					</span>
					<span className={ui.actions}>
						<Button
							density="compact"
							hierarchy="secondary"
							onClick={() => void navigator.clipboard.writeText(login.code).then(() => setCopied(true))}
						>
							{copied ? "Copied" : "Copy code"}
						</Button>
						<Button density="compact" onClick={() => window.open(login.url, "_blank", "noopener,noreferrer")}>
							Open the page
						</Button>
						<Button density="compact" hierarchy="tertiary" onClick={() => action.run((ctx) => cancelSignIn(ctx))}>
							Cancel
						</Button>
					</span>
				</>
			) : (
				<>
					<span>
						{login.state === "failed" ? (
							<>
								<strong>Not signed in.</strong> {login.why}
							</>
						) : (
							<>
								<strong>Demo data.</strong> These machines are invented. Sign in to see and manage your own.
							</>
						)}
					</span>
					<Button
						density="compact"
						onClick={() => action.run((ctx) => signIn({}, ctx))}
						pending={action.pending || login.state === "starting"}
					>
						Sign in to instabox
					</Button>
				</>
			)}
			<ErrorLine text={action.error} />
		</section>
	);
}

/** Who this device's CLI is signed in as, and out again. */
export function SignInPart({ account, login }: { readonly account: Account; readonly login: string }) {
	const { signOut } = account.plain;
	const { source, api } = account.data.connection;
	const action = useAction(account);
	return (
		<Card name="sign-in" title="Sign-in">
			<Facts
				facts={[
					["Signed in as", source === "demo" ? "Nobody: this is demo data" : login],
					["With", source === "demo" ? "–" : "The instabox CLI on this device"],
					["API", api],
				]}
			/>
			<p className={ui.muted} style={{ margin: 0 }}>
				The app uses the same sign-in as the <code>instabox</code> command here. Its token stays on Pi's server and
				is renewed by the CLI.
			</p>
			{source === "demo" ? null : (
				<Sure
					ask="The instabox command here is signed out too."
					disabled={action.pending}
					label="Sign out"
					onYes={() => action.run((ctx) => signOut(ctx))}
				/>
			)}
			<ErrorLine text={action.error} />
		</Card>
	);
}
