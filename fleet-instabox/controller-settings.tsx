// Owner-only InstaBox Fleet controller settings panel.
// Rendered both on `InstaboxControllerKind` Settings and as a `preferenceSection` under "Your preferences".

import { Button, Notice, Stack, Text } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	InputRow,
	PickRow,
	RowHeading,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useHeld,
	useMe,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import type { PreferenceSectionProps } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useRef, useState } from "react";
import type { InstaboxControllerKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { type AuthMode, type CliAuthStatus, DEFAULT_TEMPLATE, InstaboxController } from "./own.ts";

const CONTROLLER_READ = ["config"] as const;

const AUTH_MODE_OPTIONS = [
	{ value: "both", label: "Vault API key or local CLI" },
	{ value: "api-key", label: "Vault API key only" },
	{ value: "cli", label: "Local instabox CLI only" },
] as const;

/** Controller settings rendered inside `InstaboxControllerKind`'s Settings page. */
export function InstaboxControllerSettings({ readOnly }: ThingSettingsProps<typeof InstaboxControllerKind>) {
	return <ControllerSettingsPanel readOnly={readOnly} />;
}

/** Controller settings rendered as a `preferenceSection` under "Your preferences". */
export function InstaboxControllerSection(_props: PreferenceSectionProps) {
	return <ControllerSettingsPanel readOnly={false} />;
}

function ControllerSettingsPanel({ readOnly }: { readonly readOnly: boolean }) {
	const { t } = useMessages(messages);
	const me = useMe();
	const hold = useHeld(InstaboxController, {}, CONTROLLER_READ);

	if (me?.kind !== "person" || !me.owner) {
		return <Text>{t("controllerUnavailable")}</Text>;
	}
	switch (hold.kind) {
		case "loading":
			return <Text role="status">{t("loading")}</Text>;
		case "unavailable":
			return <Text>{hold.why ?? t("controllerUnavailable")}</Text>;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready":
			return <ControllerEditor held={hold.held} readOnly={readOnly} />;
	}
}

type ReadyControllerHold = Extract<
	ReturnType<typeof useHeld<typeof InstaboxController, typeof CONTROLLER_READ>>,
	{ kind: "ready" }
>["held"];

function ControllerEditor({ held, readOnly }: { readonly held: ReadyControllerHold; readonly readOnly: boolean }) {
	const { t } = useMessages(messages);
	const cfg = held.data.config;

	const [apiBaseUrl, setApiBaseUrl] = useState(cfg.apiBaseUrl);
	const [authMode, setAuthMode] = useState<AuthMode>(cfg.authMode);
	const [defaultTemplate, setDefaultTemplate] = useState(cfg.defaultTemplate);
	const [defaultSnapshotId, setDefaultSnapshotId] = useState(cfg.defaultSnapshotId);
	const [autoSuspend, setAutoSuspend] = useState(String(cfg.defaultAutoSuspendSeconds));
	const [sshGatewayHost, setSshGatewayHost] = useState(cfg.sshGatewayHost);
	const [sshGatewayPort, setSshGatewayPort] = useState(String(cfg.sshGatewayPort));
	const [graceHours, setGraceHours] = useState(String(Math.round(cfg.deleteGracePeriodMs / 3_600_000)));
	// Uncontrolled ref for API key entry so raw secrets never enter React state or fiber props.
	const apiKeyRef = useRef<HTMLInputElement>(null);
	const [cliStatus, setCliStatus] = useState<CliAuthStatus | undefined>(undefined);
	const [savedNote, setSavedNote] = useState<string | undefined>(undefined);

	useEffect(() => {
		setApiBaseUrl(cfg.apiBaseUrl);
		setAuthMode(cfg.authMode);
		setDefaultTemplate(cfg.defaultTemplate);
		setDefaultSnapshotId(cfg.defaultSnapshotId);
		setAutoSuspend(String(cfg.defaultAutoSuspendSeconds));
		setSshGatewayHost(cfg.sshGatewayHost);
		setSshGatewayPort(String(cfg.sshGatewayPort));
		setGraceHours(String(Math.round(cfg.deleteGracePeriodMs / 3_600_000)));
	}, [
		cfg.apiBaseUrl,
		cfg.authMode,
		cfg.defaultTemplate,
		cfg.defaultSnapshotId,
		cfg.defaultAutoSuspendSeconds,
		cfg.sshGatewayHost,
		cfg.sshGatewayPort,
		cfg.deleteGracePeriodMs,
	]);

	// Independent `useAction` hooks.
	const saving = useAction(held);
	const togglingArm = useAction(held);
	const savingKey = useAction(held);
	const clearingKey = useAction(held);
	const checkingCli = useAction(held);

	const busy =
		saving.pending || togglingArm.pending || savingKey.pending || clearingKey.pending || checkingCli.pending;
	const error = saving.error ?? togglingArm.error ?? savingKey.error ?? clearingKey.error ?? checkingCli.error;

	const onSave = () => {
		const suspendNum = Number.parseInt(autoSuspend.trim(), 10);
		const portNum = Number.parseInt(sshGatewayPort.trim(), 10);
		const graceHoursNum = Number.parseFloat(graceHours.trim());
		void saving.run(async (ctx) => {
			await held.plain.configure(
				{
					apiBaseUrl: apiBaseUrl.trim() || "https://api.instabox.sh",
					authMode,
					defaultTemplate: defaultTemplate.trim(),
					defaultSnapshotId: defaultSnapshotId.trim(),
					defaultAutoSuspendSeconds: Number.isNaN(suspendNum) ? cfg.defaultAutoSuspendSeconds : suspendNum,
					sshGatewayHost: sshGatewayHost.trim() || "ssh.instabox.sh",
					sshGatewayPort: Number.isNaN(portNum) ? cfg.sshGatewayPort : portNum,
					deleteGracePeriodMs: Number.isNaN(graceHoursNum)
						? cfg.deleteGracePeriodMs
						: Math.max(0, Math.round(graceHoursNum * 3_600_000)),
				},
				ctx,
			);
			setSavedNote("Controller settings saved.");
		});
	};

	const locked = readOnly || busy;

	return (
		<Stack data-instabox-controller="" gap="medium">
			<RowHeading>{t("controllerHeading")}</RowHeading>

			<Notice.Root live={false} semantic={cfg.deletionArmed ? "warning" : "information"}>
				<Notice.Icon />
				<Notice.Title>{cfg.deletionArmed ? t("armedBanner") : t("auditBanner")}</Notice.Title>
			</Notice.Root>

			<RowList>
				<InputRow
					data={{ "data-instabox-cfg": "apiBaseUrl" }}
					label={t("apiBaseUrlLabel")}
					onChange={locked ? () => {} : setApiBaseUrl}
					value={apiBaseUrl}
				/>
				<PickRow
					data={{ "data-instabox-cfg": "authMode" }}
					label={t("authModeLabel")}
					onPick={
						locked
							? undefined
							: (value) =>
									setAuthMode(value === "cli" || value === "api-key" || value === "both" ? value : "both")
					}
					options={AUTH_MODE_OPTIONS}
					value={authMode}
				/>
				<InputRow
					data={{ "data-instabox-cfg": "defaultTemplate" }}
					label={t("templateLabel")}
					onChange={locked ? () => {} : setDefaultTemplate}
					placeholder={DEFAULT_TEMPLATE}
					value={defaultTemplate}
				/>
				<InputRow
					data={{ "data-instabox-cfg": "defaultSnapshotId" }}
					label={t("snapshotLabel")}
					onChange={locked ? () => {} : setDefaultSnapshotId}
					value={defaultSnapshotId}
				/>
				<InputRow
					data={{ "data-instabox-cfg": "autoSuspend" }}
					label={t("autoSuspendLabel")}
					onChange={locked ? () => {} : setAutoSuspend}
					value={autoSuspend}
				/>
				<InputRow
					data={{ "data-instabox-cfg": "sshGatewayHost" }}
					label={t("sshGatewayHostLabel")}
					onChange={locked ? () => {} : setSshGatewayHost}
					value={sshGatewayHost}
				/>
				<InputRow
					data={{ "data-instabox-cfg": "sshGatewayPort" }}
					label={t("sshGatewayPortLabel")}
					onChange={locked ? () => {} : setSshGatewayPort}
					value={sshGatewayPort}
				/>
				<InputRow
					data={{ "data-instabox-cfg": "graceHours" }}
					label={t("graceHoursLabel")}
					onChange={locked ? () => {} : setGraceHours}
					value={graceHours}
				/>
				<SwitchRow
					checked={cfg.deletionArmed}
					data={{ "data-instabox-cfg": "deletionArmed" }}
					description={t("deletionArmedDescription")}
					disabled={locked}
					label={t("deletionArmedLabel")}
					onChange={(checked) =>
						void togglingArm.run(async (ctx) => {
							await held.plain.configure({ deletionArmed: checked }, ctx);
						})
					}
				/>
			</RowList>

			{!readOnly ? (
				<Stack direction="row" gap="small">
					<Button
						data-instabox-save-controller=""
						disabled={busy}
						hierarchy="primary"
						onClick={onSave}
						pending={saving.pending}
						type="button"
					>
						{t("saveSettingsAction")}
					</Button>
				</Stack>
			) : null}

			<RowList>
				<ValueRow label="Vault API key" value={cfg.hasApiKey ? "Stored in Pi Secrets vault" : "Not configured"} />
				<ValueRow
					label="Local instabox CLI"
					value={cfg.cliAuthenticated ? `Signed in (${cfg.cliUser})` : "Not checked / not signed in"}
				/>
				{!readOnly ? (
					<ValueRow
						control={
							<input
								aria-label={t("apiKeyLabel")}
								autoComplete="off"
								data-instabox-cfg="apiKey"
								disabled={busy}
								placeholder="ibk_... (stored encrypted in Vault)"
								ref={apiKeyRef}
								type="password"
							/>
						}
						label={t("apiKeyLabel")}
					/>
				) : null}
			</RowList>

			{!readOnly ? (
				<Stack direction="row" gap="small" wrap="wrap">
					<Button
						data-instabox-save-key=""
						disabled={busy}
						hierarchy="secondary"
						onClick={() => {
							const inputEl = apiKeyRef.current;
							const keyVal = inputEl?.value.trim() ?? "";
							if (inputEl !== null) inputEl.value = "";
							if (keyVal === "") return;
							void savingKey.run(async (ctx) => {
								await held.plain.setApiKey({ apiKey: keyVal }, ctx);
								setSavedNote("API key stored in Pi Secrets vault.");
							});
						}}
						pending={savingKey.pending}
						type="button"
					>
						{t("saveApiKeyAction")}
					</Button>
					<Button
						data-instabox-clear-key=""
						disabled={busy || !cfg.hasApiKey}
						hierarchy="secondary"
						onClick={() =>
							void clearingKey.run(async (ctx) => {
								await held.plain.clearApiKey(ctx);
								setSavedNote("API key removed from Vault.");
							})
						}
						pending={clearingKey.pending}
						type="button"
					>
						{t("clearApiKeyAction")}
					</Button>
					<Button
						data-instabox-check-cli=""
						disabled={busy}
						hierarchy="secondary"
						onClick={() =>
							void checkingCli.run(async (ctx) => {
								const status = await held.plain.checkCliAuth(ctx);
								setCliStatus(status);
							})
						}
						pending={checkingCli.pending}
						type="button"
					>
						{t("checkCliAction")}
					</Button>
				</Stack>
			) : null}

			{cliStatus !== undefined ? (
				<Notice.Root live={false} semantic="information">
					<Notice.Icon />
					<Notice.Title>{cliStatus.detail}</Notice.Title>
				</Notice.Root>
			) : null}

			{savedNote !== undefined ? (
				<Notice.Root data-instabox-saved="" live={false} semantic="information">
					<Notice.Icon />
					<Notice.Title>{savedNote}</Notice.Title>
				</Notice.Root>
			) : null}

			{error !== undefined ? <ErrorLine text={error} /> : null}
		</Stack>
	);
}
