// Settings & lifecycle controls for `InstaboxMachineKind`.
// Uses independent `useAction` hooks per action and module-level read arrays.

import { Button, Chip, Notice, Stack } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	RowHeading,
	RowList,
	type ThingSettingsProps,
	useAction,
	useHeld,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { MachineSettingsExtras } from "@earendil-works/pi-roam/v1/web/environments";
import { useState } from "react";
import type { CleanupCheckResult, DeleteResult, InstaboxMachineKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { InstaboxController, SHARED_MULTI_SESSION } from "./own.ts";

const CONTROLLER_READ = ["config"] as const;

function chipSemanticFor(cloudState: string): "positive" | "warning" | "negative" | "neutral" {
	switch (cloudState) {
		case "running":
			return "positive";
		case "suspended":
		case "stopped":
		case "provisioning":
			return "warning";
		case "quarantined":
			return "negative";
		default:
			return "neutral";
	}
}

function formatEpoch(epochMs: number | undefined, noneText: string): string {
	if (!epochMs || epochMs <= 0) return noneText;
	return new Date(epochMs).toISOString();
}

/** Settings & lifecycle panel for an InstaBox execution machine. */
export function InstaboxMachineSettings({
	workspace,
	thing,
	readOnly,
	held,
}: ThingSettingsProps<typeof InstaboxMachineKind>) {
	const { t } = useMessages(messages);
	const manage = held.can.manage;
	const cloudState = useWatch(manage?.cloudState);
	const machineId = useWatch(manage?.machineId);
	const template = useWatch(manage?.template);
	const boundSessionId = useWatch(manage?.boundSessionId);
	const activeLeaseCount = useWatch(manage?.activeLeaseCount);
	const cleanupStatus = useWatch(manage?.cleanupStatus);
	const quarantineReason = useWatch(manage?.quarantineReason);
	const settledAt = useWatch(manage?.settledAt);
	const deleteEligibleAt = useWatch(manage?.deleteEligibleAt);
	const generation = useWatch(manage?.generation);
	const workspaceDir = useWatch(manage?.workspaceDir);

	const controllerHold = useHeld(InstaboxController, {}, CONTROLLER_READ);
	const deletionArmed = controllerHold.kind === "ready" ? controllerHold.held.data.config.deletionArmed : false;

	// Independent `useAction` hooks for every action button.
	const waking = useAction(manage);
	const pausing = useAction(manage);
	const refreshing = useAction(manage);
	const settling = useAction(manage);
	const reopening = useAction(manage);
	const verifying = useAction(manage);
	const deleting = useAction(manage);
	const switchingShare = useAction(manage);

	const [lastCleanup, setLastCleanup] = useState<CleanupCheckResult | undefined>(undefined);
	const [lastDelete, setLastDelete] = useState<DeleteResult | undefined>(undefined);

	const anyPending =
		waking.pending ||
		pausing.pending ||
		refreshing.pending ||
		settling.pending ||
		reopening.pending ||
		verifying.pending ||
		deleting.pending ||
		switchingShare.pending;

	const firstError =
		waking.error ??
		pausing.error ??
		refreshing.error ??
		settling.error ??
		reopening.error ??
		verifying.error ??
		deleting.error ??
		switchingShare.error;

	if (manage === undefined || cloudState === undefined) {
		return <MachineSettingsExtras machine={thing} readOnly={readOnly} workspace={workspace} />;
	}

	const isSettled = (settledAt ?? 0) > 0;

	return (
		<Stack data-instabox-settings="" gap="medium">
			<Notice.Root data-instabox-audit-banner="" live={false} semantic={deletionArmed ? "warning" : "information"}>
				<Notice.Icon />
				<Notice.Title>{deletionArmed ? t("armedBanner") : t("auditBanner")}</Notice.Title>
			</Notice.Root>

			<RowList>
				<ValueRow
					label={t("cloudStateLabel")}
					value={
						<Chip.Root
							data-instabox-cloud-state={cloudState}
							semantic={chipSemanticFor(cloudState)}
							variant="soft"
						>
							<Chip.Label>{cloudState}</Chip.Label>
						</Chip.Root>
					}
				/>
				<ValueRow label={t("machineIdLabel")} value={machineId || t("none")} />
				<ValueRow label={t("templateLabel")} value={template || t("none")} />
				<ValueRow label={t("workspaceDirLabel")} value={workspaceDir || t("none")} />
				<ValueRow
					label={t("boundSessionLabel")}
					value={
						boundSessionId === SHARED_MULTI_SESSION
							? "Shared (multiple / child threads)"
							: boundSessionId || t("none")
					}
				/>
				<ValueRow label={t("activeLeasesLabel")} value={String(activeLeaseCount ?? 0)} />
				<ValueRow
					data={{ "data-instabox-cleanup-status": cleanupStatus ?? "idle" }}
					label={t("cleanupStatusLabel")}
					value={cleanupStatus ?? "idle"}
				/>
				<ValueRow label={t("settledAtLabel")} value={formatEpoch(settledAt, t("none"))} />
				<ValueRow label={t("deleteEligibleAtLabel")} value={formatEpoch(deleteEligibleAt, t("none"))} />
				<ValueRow label={t("generationLabel")} value={String(generation ?? 0)} />
				{quarantineReason ? <ValueRow label={t("quarantineReasonLabel")} value={quarantineReason} /> : null}
			</RowList>

			{!readOnly ? (
				<Stack gap="small">
					<RowHeading>{t("actionsHeading")}</RowHeading>
					<Stack direction="row" gap="small" wrap="wrap">
						<Button
							data-instabox-action="wake"
							disabled={anyPending || cloudState === "running" || cloudState === "quarantined"}
							hierarchy="primary"
							onClick={() => void waking.run((ctx) => manage.wake(ctx))}
							pending={waking.pending}
							type="button"
						>
							{t("wakeAction")}
						</Button>
						<Button
							data-instabox-action="pause"
							disabled={anyPending || cloudState !== "running"}
							hierarchy="secondary"
							onClick={() => void pausing.run((ctx) => manage.pause(ctx))}
							pending={pausing.pending}
							type="button"
						>
							{t("pauseAction")}
						</Button>
						<Button
							data-instabox-action="toggle-shared"
							disabled={anyPending}
							hierarchy="secondary"
							onClick={() =>
								void switchingShare.run((ctx) =>
									manage.bindSession(
										{ sessionId: boundSessionId === SHARED_MULTI_SESSION ? "" : SHARED_MULTI_SESSION },
										ctx,
									),
								)
							}
							pending={switchingShare.pending}
							type="button"
						>
							{boundSessionId === SHARED_MULTI_SESSION ? "Switch to dedicated" : "Allow multiple threads"}
						</Button>
						<Button
							data-instabox-action="refresh"
							disabled={anyPending}
							hierarchy="secondary"
							onClick={() => void refreshing.run((ctx) => manage.refresh(ctx))}
							pending={refreshing.pending}
							type="button"
						>
							{t("refreshAction")}
						</Button>
						{!isSettled ? (
							<Button
								data-instabox-action="settle"
								disabled={anyPending}
								hierarchy="secondary"
								onClick={() => void settling.run((ctx) => manage.settle({}, ctx))}
								pending={settling.pending}
								type="button"
							>
								{t("settleAction")}
							</Button>
						) : (
							<Button
								data-instabox-action="reopen"
								disabled={anyPending}
								hierarchy="secondary"
								onClick={() => void reopening.run((ctx) => manage.reopen(ctx))}
								pending={reopening.pending}
								type="button"
							>
								{t("reopenAction")}
							</Button>
						)}
						<Button
							data-instabox-action="verify-cleanup"
							disabled={anyPending}
							hierarchy="secondary"
							onClick={() =>
								void verifying.run(async (ctx) => {
									const res = await manage.verifyCleanup(ctx);
									setLastCleanup(res);
								})
							}
							pending={verifying.pending}
							type="button"
						>
							{t("verifyCleanupAction")}
						</Button>
						<Button
							data-instabox-action="request-delete"
							disabled={anyPending || !isSettled || cleanupStatus !== "clean"}
							hierarchy="secondary"
							onClick={() =>
								void deleting.run(async (ctx) => {
									const res = await manage.requestDelete(
										machineId ? { confirmMachineId: machineId } : {},
										ctx,
									);
									setLastDelete(res);
								})
							}
							pending={deleting.pending}
							semantic="negative"
							type="button"
						>
							{t("deleteAction")}
						</Button>
					</Stack>
				</Stack>
			) : null}

			{lastCleanup !== undefined ? (
				<Notice.Root
					data-instabox-cleanup-result={lastCleanup.clean ? "clean" : "quarantined"}
					live={false}
					semantic={lastCleanup.clean ? "information" : "negative"}
				>
					<Notice.Icon />
					<Notice.Title>
						{lastCleanup.clean
							? "Cleanup verified clean (0 dirty files, 0 stashes, 0 unpushed commits)."
							: `Cleanup failed closed (quarantined): ${lastCleanup.reasons.join(", ")}`}
					</Notice.Title>
				</Notice.Root>
			) : null}

			{lastDelete !== undefined ? (
				<Notice.Root
					data-instabox-delete-result={lastDelete.reason}
					live={false}
					semantic={lastDelete.deleted ? "warning" : "information"}
				>
					<Notice.Icon />
					<Notice.Title>
						{lastDelete.deleted
							? "Cloud VM deleted."
							: lastDelete.auditOnly
								? `Audit-only mode (${lastDelete.reason}): cloud VM retained.`
								: `Deletion blocked (${lastDelete.reason}): cloud VM retained.`}
					</Notice.Title>
				</Notice.Root>
			) : null}

			{firstError !== undefined ? <ErrorLine text={firstError} /> : null}

			<MachineSettingsExtras machine={thing} readOnly={readOnly} workspace={workspace} />
		</Stack>
	);
}
