// Web facet for `executor`: owner-only Settings -> Executor panel with live CLI status and headless login.

import { Button, Input } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, TerminalIcon, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useEffectEvent, useState } from "react";
import { ContextProviders } from "../context-hub/contract.web.ts";
import { executorSources } from "./context.web.tsx";
import {
	DEFAULT_EXECUTOR_HOST,
	ExecutorApps,
	ExecutorBridge,
	ExecutorInlineApps,
	ExecutorInlineRefresh,
	type ExecutorLoginState,
	type ExecutorStatus,
} from "./contract.ts";
import { messages } from "./messages.ts";

const READ_BRIDGE = ["config", "canConfigure"] as const;
const NO_PARAMS = {} as const;

export default defineFacet((_host, self) => {
	preferenceSection(self, {
		name: "executor",
		title: messages.message("preferencesTitle"),
		icon: TerminalIcon,
		component: ExecutorSettings,
	});
	self.contribute(ContextProviders, executorSources);
	self.contribute(Translations, messages.translations);
});

function ExecutorSettings() {
	const hold = useHeld(ExecutorBridge, NO_PARAMS, READ_BRIDGE);
	const canConfigure = hold.kind === "ready" && hold.held.data.canConfigure;
	const saved = hold.kind === "ready" ? hold.held.data.config : undefined;
	const plain = hold.kind === "ready" ? hold.held.plain : undefined;

	const statusAction = useAction();
	const saveAction = useAction();
	const loginAction = useAction();

	const [status, setStatus] = useState<ExecutorStatus | null>(null);
	const [login, setLogin] = useState<ExecutorLoginState | null>(null);
	const [hostDraft, setHostDraft] = useState(DEFAULT_EXECUTOR_HOST);
	const [profileDraft, setProfileDraft] = useState("");
	const [binaryDraft, setBinaryDraft] = useState("");
	const [injectPrompt, setInjectPrompt] = useState(true);
	const [notice, setNotice] = useState<string>();
	const [inlineApps, setInlineApps] = usePreference(ExecutorInlineApps);
	const [inlineRefresh, setInlineRefresh] = usePreference(ExecutorInlineRefresh);
	const [appsNotice, setAppsNotice] = useState<string>();
	const appsHold = useHeld(ExecutorApps, NO_PARAMS, ["apps", "loadedAt"] as const);
	const appsPlain = appsHold.kind === "ready" ? appsHold.held.plain : undefined;
	const appsLoadedAt = appsHold.kind === "ready" ? appsHold.held.data.loadedAt : 0;
	const appsCount = appsHold.kind === "ready" ? appsHold.held.data.apps.length : 0;
	const appsRefreshAction = useAction(appsHold.kind === "ready" ? appsHold.held : undefined);
	const appsClearAction = useAction(appsHold.kind === "ready" ? appsHold.held : undefined);

	useEffect(() => {
		if (!saved) return;
		setHostDraft(saved.host || DEFAULT_EXECUTOR_HOST);
		setProfileDraft(saved.profile || "");
		setBinaryDraft(saved.binaryPath || "");
		setInjectPrompt(saved.injectPrompt);
	}, [saved]);

	const refreshStatus = useEffectEvent(async () => {
		if (!plain || !canConfigure) return;
		const res = await statusAction.run((ctx) => plain.status({}, ctx));
		if (res.kind === "done") setStatus(res.value);
	});

	const loadInitialLogin = useEffectEvent(async () => {
		if (!plain || !canConfigure) return;
		const res = await loginAction.run((ctx) => plain.loginState({}, ctx));
		if (res.kind === "done" && res.value.active) setLogin(res.value);
	});

	const ready = plain !== undefined && canConfigure;

	useEffect(() => {
		if (!ready) return;
		void refreshStatus();
		void loadInitialLogin();
	}, [ready]);

	const loginActive = login?.active === true;

	useEffect(() => {
		if (!plain || !canConfigure || !loginActive) return;
		const timer = setInterval(() => {
			void plain
				.loginState({}, BACKGROUND_CONTEXT)
				.then((next) => {
					setLogin(next);
					if (!next.active && next.status === "authenticated") {
						void refreshStatus();
					}
				})
				.catch(() => {});
		}, 2000);
		return () => clearInterval(timer);
	}, [plain, canConfigure, loginActive]);

	const saveConfig = async () => {
		if (!plain || !canConfigure) return;
		setNotice(undefined);
		const res = await saveAction.run((ctx) =>
			plain.setConfig(
				{
					host: hostDraft.trim() || DEFAULT_EXECUTOR_HOST,
					profile: profileDraft.trim(),
					binaryPath: binaryDraft.trim(),
					injectPrompt,
				},
				ctx,
			),
		);
		if (res.kind === "done") {
			setNotice("Executor settings saved.");
			void refreshStatus();
		}
	};

	const startLogin = async () => {
		if (!plain || !canConfigure) return;
		setNotice(undefined);
		const res = await loginAction.run((ctx) => plain.startLogin({}, ctx));
		if (res.kind === "done") setLogin(res.value);
	};

	const stopLogin = async () => {
		if (!plain || !canConfigure) return;
		const res = await loginAction.run((ctx) => plain.stopLogin({}, ctx));
		if (res.kind === "done") setLogin(res.value);
	};

	if (hold.kind === "loading") return <p>Loading Executor settings…</p>;
	if (!canConfigure) {
		return <p>Only the Pi owner can view or configure the host Executor CLI bridge.</p>;
	}

	return (
		<div style={{ display: "grid", gap: "14px", maxWidth: "680px" }} data-executor-settings="">
			<p style={{ margin: 0, color: "var(--muted, #64748b)", fontSize: "0.9rem" }}>
				Exposes your host&apos;s authenticated <code>executor</code> CLI as Code Mode tools (
				<code>executor__search</code>, <code>executor__call</code>, <code>executor__execute</code>,{" "}
				<code>executor__skills</code>) for both local threads and remote InstaBox VM threads, with zero credentials
				stored on VMs.
			</p>

			<div
				style={{
					border: "1px solid var(--border, #e2e8f0)",
					borderRadius: "10px",
					padding: "14px",
					display: "grid",
					gap: "10px",
				}}
			>
				<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
					<strong>Host CLI Status</strong>
					<Button
						density="compact"
						disabled={statusAction.pending}
						hierarchy="secondary"
						onClick={() => void refreshStatus()}
						type="button"
					>
						{statusAction.pending ? "Checking…" : "Refresh Status"}
					</Button>
				</div>
				{status ? (
					<div style={{ display: "grid", gap: "4px", fontSize: "0.88rem" }}>
						<div>
							CLI:{" "}
							<strong>{status.installed ? `Installed (${status.version || "ready"})` : "Not installed"}</strong>
						</div>
						<div>
							Sign-in:{" "}
							<strong style={{ color: status.authenticated ? "#15803d" : "#b45309" }}>
								{status.authenticated
									? `Authenticated${status.organization ? ` · ${status.organization}` : ""}`
									: "Not signed in"}
							</strong>
						</div>
						<div>
							Host: <code>{status.host}</code>
							{status.scope ? ` · ${status.scope}` : ""}
						</div>
						{status.detail ? (
							<div style={{ color: "var(--muted, #64748b)", whiteSpace: "pre-wrap" }}>{status.detail}</div>
						) : null}
					</div>
				) : (
					<div style={{ fontSize: "0.88rem", color: "var(--muted, #64748b)" }}>Checking host CLI…</div>
				)}

				<div style={{ display: "flex", gap: "8px", flexWrap: "wrap", paddingTop: "4px" }}>
					<Button disabled={loginAction.pending} onClick={() => void startLogin()} type="button">
						{login?.active ? "Restart Headless Login" : "Start Headless Login"}
					</Button>
					{login?.active ? (
						<Button hierarchy="secondary" onClick={() => void stopLogin()} type="button">
							Cancel Login
						</Button>
					) : null}
				</div>

				{login &&
				(login.active || login.verificationUrl || login.status === "authenticated" || login.status === "error") ? (
					<div
						style={{
							border: "1px solid var(--border, #cbd5e1)",
							borderRadius: "8px",
							padding: "10px 12px",
							display: "grid",
							gap: "6px",
							fontSize: "0.88rem",
						}}
					>
						{login.verificationUrl ? (
							<div>
								Open in browser:{" "}
								<a href={login.verificationUrl} rel="noreferrer" target="_blank">
									{login.verificationUrl}
								</a>
							</div>
						) : null}
						{login.userCode ? (
							<div>
								Device code: <code style={{ fontWeight: 700, fontSize: "1rem" }}>{login.userCode}</code>
							</div>
						) : null}
						{login.detail ? (
							<div style={{ color: "var(--muted, #64748b)", whiteSpace: "pre-wrap" }}>{login.detail}</div>
						) : null}
					</div>
				) : null}
			</div>

			<div
				style={{
					border: "1px solid var(--border, #e2e8f0)",
					borderRadius: "10px",
					padding: "14px",
					display: "grid",
					gap: "10px",
				}}
			>
				<strong>Configuration</strong>
				<div style={{ display: "grid", gap: "4px", fontSize: "0.88rem" }}>
					<span>Executor Host</span>
					<Input
						aria-label="Executor Host"
						onChange={(e) => setHostDraft(e.currentTarget.value)}
						value={hostDraft}
					/>
				</div>
				<div style={{ display: "grid", gap: "4px", fontSize: "0.88rem" }}>
					<span>Profile (optional)</span>
					<Input
						aria-label="Executor Profile"
						onChange={(e) => setProfileDraft(e.currentTarget.value)}
						placeholder="default"
						value={profileDraft}
					/>
				</div>
				<div style={{ display: "grid", gap: "4px", fontSize: "0.88rem" }}>
					<span>Binary Path Override (optional)</span>
					<Input
						aria-label="Executor Binary Path Override"
						onChange={(e) => setBinaryDraft(e.currentTarget.value)}
						placeholder="~/.local/bin/executor"
						value={binaryDraft}
					/>
				</div>
				<label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.88rem" }}>
					<input
						checked={injectPrompt}
						onChange={(e) => setInjectPrompt(e.currentTarget.checked)}
						type="checkbox"
					/>
					<span>Include WyrdWerk boot &amp; skills workflow prompt in agent sessions</span>
				</label>
				<div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
					<Button disabled={saveAction.pending} onClick={() => void saveConfig()} type="button">
						Save
					</Button>
					{notice ? <span style={{ fontSize: "0.86rem", color: "#15803d" }}>{notice}</span> : null}
				</div>
				<ErrorLine text={statusAction.error || saveAction.error || loginAction.error} />
			</div>

			<div
				style={{
					border: "1px solid var(--border, #e2e8f0)",
					borderRadius: "10px",
					padding: "14px",
					display: "grid",
					gap: "10px",
				}}
				data-executor-apps-settings=""
			>
				<strong>App discovery (Context Hub)</strong>
				<p style={{ margin: 0, color: "var(--muted, #64748b)", fontSize: "0.85rem" }}>
					Discover authorized Executor apps through the existing read-only CLI bridge and cache only their names,
					slugs, versions and optional tool/skill names in server RAM. No source, configuration, account or
					credential data is returned to the browser.
				</p>
				<div style={{ fontSize: "0.88rem" }}>
					Cached apps: <strong>{appsCount}</strong>
					{appsLoadedAt > 0 ? ` · loaded ${new Date(appsLoadedAt).toLocaleString()}` : " · not loaded"}
				</div>
				<div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
					<Button
						density="compact"
						hierarchy="secondary"
						disabled={appsRefreshAction.pending || !appsPlain}
						onClick={async () => {
							if (!appsPlain) return;
							setAppsNotice(undefined);
							const res = await appsRefreshAction.run((ctx) => appsPlain.refresh({}, ctx));
							if (res.kind === "done") {
								setAppsNotice(
									res.value.notice ||
										(res.value.apps.length
											? `Loaded ${res.value.apps.length} Executor apps.`
											: "No authorized Executor apps reported."),
								);
							}
						}}
						type="button"
					>
						{appsRefreshAction.pending ? "Loading…" : appsLoadedAt > 0 ? "Refresh app cache" : "Load app cache"}
					</Button>
					<Button
						density="compact"
						hierarchy="secondary"
						disabled={appsClearAction.pending || appsLoadedAt === 0 || !appsPlain}
						onClick={async () => {
							if (!appsPlain) return;
							const res = await appsClearAction.run((ctx) => appsPlain.clear({}, ctx));
							if (res.kind === "done") setAppsNotice("App cache cleared.");
						}}
						type="button"
					>
						Clear app cache
					</Button>
				</div>
				<label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.88rem" }}>
					<input
						checked={inlineApps}
						onChange={async (e) => {
							const next = e.currentTarget.checked;
							try {
								await setInlineApps(next, BACKGROUND_CONTEXT);
							} catch {
								setAppsNotice("Could not save inline app preference.");
							}
						}}
						type="checkbox"
					/>
					<span>Suggest Executor apps inline in Pi and ACP (e.g. @firecrawl → @executor:firecrawl)</span>
				</label>
				<label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.88rem" }}>
					<input
						checked={inlineRefresh}
						onChange={async (e) => {
							const next = e.currentTarget.checked;
							try {
								await setInlineRefresh(next, BACKGROUND_CONTEXT);
							} catch {
								setAppsNotice("Could not save inline refresh preference.");
							}
						}}
						type="checkbox"
					/>
					<span>
						Refresh missing or expired app lists on first inline lookup. Search text stays local. After a failure,
						refresh manually.
					</span>
				</label>
				{appsNotice ? <span style={{ fontSize: "0.86rem", color: "#15803d" }}>{appsNotice}</span> : null}
				<ErrorLine text={appsRefreshAction.error || appsClearAction.error} />
			</div>
		</div>
	);
}
