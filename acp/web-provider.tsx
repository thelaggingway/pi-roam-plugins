// Web UI for `AcpProviderKind`: creation form, binary/version detection, ephemeral owner-only
// headless sign-in flow (never persisted in SQLite), uncontrolled refs for auth code & API key
// inputs (cleared immediately on submit), cached model/mode/thinking discovery, and Antigravity TOS notice.

import { Button, Stack, Text } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	type MakeProps,
	type ThingSettingsProps,
	type ThingViewProps,
	useAction,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useId, useRef, useState } from "react";
import type { AcpHarness, AcpLoginChallenge, AcpProviderInput, AcpProviderKind } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./web.module.css";

export const PROVIDER_READ = ["info"] as const;

/** Creation form for a new `acp.provider`. */
export function AcpProviderMake({ blocked, onState }: MakeProps<AcpProviderInput>) {
	const { t } = useMessages(messages);
	const [harness, setHarness] = useState<AcpHarness>("antigravity");
	const [binaryPath, setBinaryPath] = useState("");
	const [profileDir, setProfileDir] = useState("");
	const harnessId = useId();
	const binId = useId();
	const profileId = useId();

	useMakeState(onState, () => {
		if (harness === "custom" && binaryPath.trim() === "") {
			return { kind: "missing", line: t("errCustomBinaryRequired") };
		}
		const defaultName =
			harness === "antigravity" ? "Google Antigravity" : harness === "mistral-vibe" ? "Mistral Vibe" : "Custom ACP";
		return {
			kind: "ready",
			name: defaultName,
			input: {
				harness,
				...(binaryPath.trim() ? { binaryPath: binaryPath.trim() } : {}),
				...(profileDir.trim() ? { profileDir: profileDir.trim() } : {}),
			},
		};
	}, [harness, binaryPath, profileDir, t]);

	return (
		<Stack gap="small">
			<label className={styles.fieldLabel} htmlFor={harnessId}>
				Harness
				<select
					className={styles.select}
					data-acp-provider-harness=""
					disabled={blocked}
					id={harnessId}
					onChange={(e) => setHarness(e.target.value as AcpHarness)}
					value={harness}
				>
					<option value="antigravity">Google Antigravity (agy acp)</option>
					<option value="mistral-vibe">Mistral Vibe (vibe-acp)</option>
					<option value="custom">Custom ACP binary</option>
				</select>
			</label>

			<label className={styles.fieldLabel} htmlFor={binId}>
				Binary path override (optional for built-ins)
				<input
					className={styles.input}
					data-acp-provider-binary=""
					disabled={blocked}
					id={binId}
					onChange={(e) => setBinaryPath(e.target.value)}
					placeholder={
						harness === "antigravity" ? "agy" : harness === "mistral-vibe" ? "vibe-acp" : "/path/to/acp"
					}
					type="text"
					value={binaryPath}
				/>
			</label>

			<label className={styles.fieldLabel} htmlFor={profileId}>
				Isolated profile directory (optional; defaults to Pi data dir, 0700)
				<input
					className={styles.input}
					data-acp-provider-profile=""
					disabled={blocked}
					id={profileId}
					onChange={(e) => setProfileDir(e.target.value)}
					placeholder="Auto-created isolated 0700 directory"
					type="text"
					value={profileDir}
				/>
			</label>

			{harness === "antigravity" ? (
				<div className={styles.tosBanner} data-acp-tos-notice="">
					<Text>
						<strong>{t("tosNoticeTitle")}</strong>
					</Text>
					<Text className={styles.muted}>{t("tosNoticeBody")}</Text>
				</div>
			) : null}
		</Stack>
	);
}

/** One-line status shown on Settings face. */
export function AcpProviderStatusLine({ held }: ThingSettingsProps<typeof AcpProviderKind, typeof PROVIDER_READ>) {
	const { info } = held.data;
	return (
		<Text className={styles.muted}>
			{info.harness} · {info.auth.status} · {info.models.length} models
		</Text>
	);
}

/** Settings face for `acp.provider`: renders auth, binary detection, API key, and model controls inside Settings. */
export function AcpProviderSettings({ held }: ThingSettingsProps<typeof AcpProviderKind, typeof PROVIDER_READ>) {
	return <AcpProviderScreen held={held} />;
}

/** Main provider view: binary detection, ephemeral owner-only auth flow, Secrets API key, and cached catalog. */
export function AcpProviderScreen({
	held,
}: {
	readonly held: ThingViewProps<typeof AcpProviderKind, typeof PROVIDER_READ>["held"];
}) {
	const { info } = held.data;
	const configure = held.can.configure;
	const action = useAction(held);
	const { t } = useMessages(messages);

	// Uncontrolled refs for secret inputs so raw API keys and OAuth codes never sit in React state.
	const authCodeRef = useRef<HTMLInputElement>(null);
	const apiKeyRef = useRef<HTMLInputElement>(null);
	const [binaryOverride, setBinaryOverride] = useState(info.binaryPath);
	const [loginChallenge, setLoginChallenge] = useState<AcpLoginChallenge | null>(null);

	const authBadgeClass =
		info.auth.status === "authenticated"
			? `${styles.badge} ${styles.badgeOk}`
			: info.auth.status === "error"
				? `${styles.badge} ${styles.badgeError}`
				: `${styles.badge} ${styles.badgeWarn}`;

	const handleSubmitAuthCode = () => {
		if (!configure) return;
		const code = authCodeRef.current?.value.trim() ?? "";
		if (!code) return;
		if (authCodeRef.current) authCodeRef.current.value = "";
		void action.run(async (ctx) => {
			await configure.completeLogin({ code }, ctx);
			setLoginChallenge(null);
		});
	};

	const handleSaveApiKey = () => {
		if (!configure) return;
		const value = apiKeyRef.current?.value.trim() ?? "";
		if (!value) return;
		if (apiKeyRef.current) apiKeyRef.current.value = "";
		void action.run((ctx) => configure.setApiKey({ apiKey: value }, ctx));
	};

	return (
		<div className={styles.page} data-acp-provider-screen="">
			{info.isAntigravity ? (
				<div className={styles.tosBanner} data-acp-tos-notice="">
					<Text>
						<strong>{t("tosNoticeTitle")}</strong>
					</Text>
					<Text className={styles.muted}>{t("tosNoticeBody")}</Text>
				</div>
			) : null}

			<div className={styles.card}>
				<div className={styles.spaceBetween}>
					<div className={styles.row}>
						<Text>
							<strong>{info.detectedAgentName || info.harness}</strong>
						</Text>
						{info.detectedVersion ? (
							<span className={styles.badge} data-acp-detected-version="">
								v{info.detectedVersion}
							</span>
						) : null}
						{info.capabilities.protocolVersion > 0 ? (
							<span className={styles.badge}>ACP v{info.capabilities.protocolVersion}</span>
						) : null}
						<span className={authBadgeClass} data-acp-auth-status={info.auth.status}>
							{info.auth.status}
						</span>
					</div>
					{configure !== undefined ? (
						<Button
							data-acp-refresh-models=""
							onClick={() => action.run((ctx) => configure.refreshModels({}, ctx))}
							pending={action.pending}
						>
							Refresh Models
						</Button>
					) : null}
				</div>

				<div className={styles.muted}>
					<div>
						Binary: <span className={styles.mono}>{info.binaryPath}</span>
					</div>
					<div>
						Isolated profile (0700): <span className={styles.mono}>{info.profileDir}</span>
					</div>
					<div>
						Capabilities:{" "}
						{[
							info.capabilities.resumeSession ? "resume" : null,
							info.capabilities.loadSession ? "load" : null,
							info.capabilities.forkSession ? "fork" : null,
							info.capabilities.closeSession ? "close" : null,
						]
							.filter(Boolean)
							.join(", ") || "not probed yet"}
					</div>
				</div>

				{configure !== undefined ? (
					<div className={styles.row}>
						<input
							aria-label="Binary path"
							className={styles.input}
							onChange={(e) => setBinaryOverride(e.target.value)}
							style={{ maxWidth: 360 }}
							type="text"
							value={binaryOverride}
						/>
						<Button
							onClick={() => action.run((ctx) => configure.updateConfig({ binaryPath: binaryOverride }, ctx))}
							pending={action.pending}
						>
							Update Binary
						</Button>
					</div>
				) : null}
			</div>

			{configure !== undefined ? (
				<div className={styles.card} data-acp-auth-card="">
					<Text>
						<strong>Authentication</strong>
					</Text>
					{info.auth.detail ? <Text className={styles.muted}>{info.auth.detail}</Text> : null}

					{info.harness !== "custom" ? (
						<div className={styles.row}>
							<Button
								data-acp-start-login=""
								onClick={() =>
									action.run(async (ctx) => {
										const challenge = await configure.startLogin({}, ctx);
										setLoginChallenge(challenge);
									})
								}
								pending={action.pending}
							>
								{info.harness === "antigravity" ? "Start Headless OAuth Login" : "Start Vibe Setup"}
							</Button>
							{info.auth.status === "in_progress" ? (
								<Button
									data-acp-check-challenge=""
									onClick={() =>
										action.run(async (ctx) => {
											const challenge = await configure.getLoginChallenge({}, ctx);
											setLoginChallenge(challenge);
										})
									}
									pending={action.pending}
								>
									Show Active Link
								</Button>
							) : null}
						</div>
					) : null}

					{loginChallenge?.loginUrl ? (
						<div className={styles.card} data-acp-login-link="">
							<Text className={styles.muted}>
								Open this ephemeral link in your browser to authenticate (never stored in SQLite):
							</Text>
							<a className={styles.mono} href={loginChallenge.loginUrl} rel="noreferrer" target="_blank">
								{loginChallenge.loginUrl}
							</a>
							{loginChallenge.userCode ? (
								<Text>
									Device code: <strong className={styles.mono}>{loginChallenge.userCode}</strong>
								</Text>
							) : null}
							{info.harness === "mistral-vibe" ? (
								<div className={styles.row}>
									<Text className={styles.muted}>
										After confirming the device code in your browser, sign-in completes automatically.
									</Text>
									<Button
										data-acp-complete-login=""
										onClick={() =>
											action.run(async (ctx) => {
												const summary = await configure.completeLogin({ code: "delegated" }, ctx);
												if (summary.status === "authenticated") {
													setLoginChallenge(null);
													await configure.refreshModels({}, ctx);
												}
											})
										}
										pending={action.pending}
									>
										Check Sign-In
									</Button>
								</div>
							) : (
								<div className={styles.row}>
									<input
										aria-label="Authorization code"
										autoComplete="off"
										className={styles.input}
										data-acp-login-code=""
										defaultValue=""
										placeholder="Paste authorization code"
										ref={authCodeRef}
										style={{ maxWidth: 360 }}
										type="password"
									/>
									<Button data-acp-complete-login="" onClick={handleSubmitAuthCode} pending={action.pending}>
										Submit Code
									</Button>
								</div>
							)}
						</div>
					) : null}

					{info.harness !== "antigravity" ? (
						<div className={styles.row}>
							<input
								aria-label="API key"
								autoComplete="off"
								className={styles.input}
								data-acp-api-key=""
								defaultValue=""
								placeholder={
									info.auth.hasApiKey
										? "Replace stored API key (Pi Roam Secrets)"
										: "Enter API key (stored in Pi Roam Secrets)"
								}
								ref={apiKeyRef}
								style={{ maxWidth: 360 }}
								type="password"
							/>
							<Button data-acp-save-api-key="" onClick={handleSaveApiKey} pending={action.pending}>
								Save API Key
							</Button>
							{info.auth.hasApiKey ? (
								<Button
									data-acp-clear-api-key=""
									onClick={() => action.run((ctx) => configure.clearApiKey({}, ctx))}
									pending={action.pending}
								>
									Clear Key
								</Button>
							) : null}
						</div>
					) : null}
				</div>
			) : null}

			<div className={styles.card} data-acp-catalog="">
				<Text>
					<strong>Cached Models ({info.models.length})</strong>
				</Text>
				{info.models.length === 0 ? (
					<Text className={styles.muted}>No models cached yet. Click Refresh Models to probe the ACP agent.</Text>
				) : (
					<div className={styles.row}>
						{info.models.map((m) => (
							<span className={styles.badge} data-acp-model-chip={m.id} key={m.id}>
								{m.name} ({m.id})
							</span>
						))}
					</div>
				)}

				{info.modes.length > 0 ? (
					<>
						<Text>
							<strong>Modes ({info.modes.length})</strong>
						</Text>
						<div className={styles.row}>
							{info.modes.map((mode) => (
								<span className={styles.badge} key={mode.id}>
									{mode.name}
								</span>
							))}
						</div>
					</>
				) : null}

				{info.configOptions.length > 0 ? (
					<>
						<Text>
							<strong>Config Options</strong>
						</Text>
						{info.configOptions.map((opt) => (
							<div className={styles.muted} key={opt.id}>
								<strong>{opt.name}</strong> ({opt.category}):{" "}
								{opt.choices.map((c) => c.value).join(", ") || opt.current}
							</div>
						))}
					</>
				) : null}
			</div>

			<ErrorLine text={action.error} />
		</div>
	);
}
