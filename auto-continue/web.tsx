// Web facet for `auto-continue`: per-thread side pane toggle (OFF by default).

import { Button, Input } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, RefreshIcon, useAction, useHeld, plugin as webPlugin } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, type SidePartProps, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { DEFAULT_AUTO_CONTINUE_POLICY, SessionAutoContinue } from "./contract.ts";
import { messages } from "./messages.ts";

const autoContinueWeb = webPlugin("auto-continue");
const AutoContinuePaneToken = autoContinueWeb.sidePart<undefined>("pane");
const READ_POLICY = ["policy", "canConfigure"] as const;

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: AutoContinuePaneToken,
			title: messages.message("paneTitle"),
			icon: RefreshIcon,
			component: AutoContinuePane,
		}),
	]);
	self.contribute(Translations, messages.translations);
});

function AutoContinuePane({ session }: SidePartProps<undefined>) {
	const hold = useHeld(SessionAutoContinue, { session }, READ_POLICY);
	const saved = hold.kind === "ready" ? hold.held.data.policy : DEFAULT_AUTO_CONTINUE_POLICY;
	const canConfigure = hold.kind === "ready" && hold.held.data.canConfigure;
	const setPolicy = hold.kind === "ready" && canConfigure ? hold.held.plain.setPolicy : undefined;
	const action = useAction();

	const [enabled, setEnabled] = useState(saved.enabled);
	const [maxRetries, setMaxRetries] = useState(String(saved.maxRetries));
	const [baseDelay, setBaseDelay] = useState(String(saved.baseDelaySeconds));
	const [continueOnLength, setContinueOnLength] = useState(saved.continueOnLength);
	const [notice, setNotice] = useState<string>();

	useEffect(() => {
		setEnabled(saved.enabled);
		setMaxRetries(String(saved.maxRetries));
		setBaseDelay(String(saved.baseDelaySeconds));
		setContinueOnLength(saved.continueOnLength);
	}, [saved]);

	const save = async (overrideEnabled?: boolean) => {
		if (!setPolicy) return;
		setNotice(undefined);
		const nextEnabled = overrideEnabled ?? enabled;
		const retries = Math.max(1, Math.min(10, Number(maxRetries) || 3));
		const delay = Math.max(2, Math.min(120, Number(baseDelay) || 5));
		const res = await action.run((ctx) =>
			setPolicy(
				{
					enabled: nextEnabled,
					maxRetries: retries,
					baseDelaySeconds: delay,
					continueOnLength,
				},
				ctx,
			),
		);
		if (res.kind === "done") {
			setNotice(nextEnabled ? "Auto-continue enabled for this thread." : "Auto-continue disabled for this thread.");
		}
	};

	return (
		<div style={{ padding: "12px", display: "grid", gap: "12px" }} data-auto-continue-pane="">
			<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
				<strong style={{ fontSize: "0.95rem" }}>Auto-Continue</strong>
				<span style={{ fontSize: "0.8rem", fontWeight: 600, color: enabled ? "#15803d" : "var(--muted, #64748b)" }}>
					{enabled ? "Active" : "Off (default)"}
				</span>
			</div>
			<p style={{ margin: 0, fontSize: "0.82rem", color: "var(--muted, #64748b)" }}>
				Opt-in host-side recovery for transient 429/5xx/network drops and output-token cutoffs. Works even when your
				browser tab is closed. Never retries auth, billing, or context-length errors.
			</p>
			<label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.86rem" }}>
				<input
					checked={enabled}
					disabled={!canConfigure || action.pending}
					onChange={(e) => {
						const v = e.currentTarget.checked;
						setEnabled(v);
						void save(v);
					}}
					type="checkbox"
				/>
				<span>Enable auto-continue for this thread</span>
			</label>
			<label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.86rem" }}>
				<input
					checked={continueOnLength}
					disabled={!canConfigure || !enabled}
					onChange={(e) => setContinueOnLength(e.currentTarget.checked)}
					type="checkbox"
				/>
				<span>Continue automatically on output-token cutoff</span>
			</label>
			<div style={{ display: "grid", gap: "4px", fontSize: "0.84rem" }}>
				<span>Max consecutive retries (1–10)</span>
				<Input
					aria-label="Max consecutive retries"
					disabled={!canConfigure || !enabled}
					onChange={(e) => setMaxRetries(e.currentTarget.value)}
					type="text"
					value={maxRetries}
				/>
			</div>
			<div style={{ display: "grid", gap: "4px", fontSize: "0.84rem" }}>
				<span>Base backoff delay (seconds, 2–120)</span>
				<Input
					aria-label="Base backoff delay in seconds"
					disabled={!canConfigure || !enabled}
					onChange={(e) => setBaseDelay(e.currentTarget.value)}
					type="text"
					value={baseDelay}
				/>
			</div>
			<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
				<Button
					density="compact"
					disabled={!canConfigure || action.pending}
					onClick={() => void save()}
					type="button"
				>
					Save policy
				</Button>
				{notice ? <span style={{ fontSize: "0.82rem", color: "#15803d" }}>{notice}</span> : null}
			</div>
			<ErrorLine text={action.error} />
		</div>
	);
}
