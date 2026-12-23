// Make form for `InstaboxMachineKind`: attach an existing InstaBox sandbox or provision a new one.

import { Stack, Text } from "@earendil-works/elanor-react";
import {
	InputRow,
	type MakeProps,
	type MakeState,
	PickRow,
	RowList,
	RowNote,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { INSTABOX_SIZE_PRESETS, INSTABOX_TEMPLATE_PRESETS, type InstaboxMachineInput } from "./contract.ts";
import { messages } from "./messages.ts";
import { DEFAULT_AUTO_SUSPEND_SECONDS, DEFAULT_TEMPLATE, DEFAULT_WORKSPACE_DIR, SHARED_MULTI_SESSION } from "./own.ts";

const MODE_OPTIONS = [
	{ value: "provision", label: "Provision new sandbox" },
	{ value: "attach", label: "Attach existing sandbox" },
] as const;

const SESSION_MODE_OPTIONS = [
	{ value: "dedicated", label: "Dedicated (1 box per thread, auto-locks to its thread)" },
	{ value: "shared", label: "Shared (multiple / child threads & parallel worktrees)" },
] as const;

const TEMPLATE_OPTIONS = INSTABOX_TEMPLATE_PRESETS.map(({ value, label }) => ({ value, label }));
const SIZE_OPTIONS = INSTABOX_SIZE_PRESETS.map(({ value, label }) => ({ value, label }));

function parseLabelTokens(raw: string): string[] | undefined {
	const tokens = raw
		.split(/[\s,]+/)
		.map((s) => s.trim())
		.filter((s) => s !== "");
	if (tokens.some((token) => !/^[^=]+=.*$/.test(token))) return undefined;
	return tokens;
}

/** Make form for creating or attaching an InstaBox execution machine. */
export function InstaboxMachineMake({ onState, blocked }: MakeProps<InstaboxMachineInput>) {
	const { t } = useMessages(messages);
	const [mode, setMode] = useState<"attach" | "provision">("provision");
	const [machineId, setMachineId] = useState("");
	const [machineName, setMachineName] = useState("");
	const [templatePreset, setTemplatePreset] = useState<string>(DEFAULT_TEMPLATE);
	const [customTemplate, setCustomTemplate] = useState("");
	const [snapshotId, setSnapshotId] = useState("");
	const [size, setSize] = useState("");
	const [sessionMode, setSessionMode] = useState<"shared" | "dedicated">("dedicated");
	const [labelsText, setLabelsText] = useState("");
	const [autoSuspend, setAutoSuspend] = useState(String(DEFAULT_AUTO_SUSPEND_SECONDS));
	const [workspaceDir, setWorkspaceDir] = useState(DEFAULT_WORKSPACE_DIR);

	const parsedSuspend = Number.parseInt(autoSuspend.trim(), 10);
	const validSuspend = !Number.isNaN(parsedSuspend) && parsedSuspend >= 0 && parsedSuspend <= 86_400;
	const trimmedId = machineId.trim();
	const trimmedName = machineName.trim();
	const trimmedTemplate = templatePreset === "custom" ? customTemplate.trim() : templatePreset;
	const trimmedSnapshot = snapshotId.trim();
	const trimmedWorkspace = workspaceDir.trim() || DEFAULT_WORKSPACE_DIR;
	const parsedLabels = useMemo(() => (mode === "provision" ? parseLabelTokens(labelsText) : []), [mode, labelsText]);
	const pickedSize = INSTABOX_SIZE_PRESETS.find((preset) => preset.value === size);
	const proposedName = trimmedName || (mode === "attach" ? trimmedId : trimmedTemplate || "instabox");

	useMakeState(onState, (): MakeState<InstaboxMachineInput> => {
		if (!validSuspend) {
			return { kind: "missing", line: "Auto-suspend must be 0 to 86400 seconds.", name: proposedName };
		}
		if (mode === "attach" && trimmedId === "") {
			return { kind: "missing", line: t("invalidMachineId"), name: proposedName };
		}
		if (mode === "provision" && trimmedSnapshot === "" && trimmedTemplate === "") {
			return { kind: "missing", line: "Choose a template or enter a snapshot ID.", name: proposedName };
		}
		if (mode === "provision" && parsedLabels === undefined) {
			return {
				kind: "missing",
				line: "Labels must be key=value pairs (space or comma separated).",
				name: proposedName,
			};
		}
		const input: InstaboxMachineInput = {
			mode,
			...(mode === "attach" ? { machineId: trimmedId } : {}),
			...(trimmedName !== "" ? { machineName: trimmedName } : {}),
			...(trimmedSnapshot !== "" ? { snapshotId: trimmedSnapshot } : {}),
			...(trimmedSnapshot === "" && trimmedTemplate !== "" ? { template: trimmedTemplate } : {}),
			...(mode === "provision" && pickedSize?.vcpus !== undefined ? { vcpus: pickedSize.vcpus } : {}),
			...(mode === "provision" && pickedSize?.memMiB !== undefined ? { memMiB: pickedSize.memMiB } : {}),
			...(mode === "provision" && parsedLabels && parsedLabels.length > 0 ? { labels: parsedLabels } : {}),
			...(sessionMode === "shared" ? { boundSessionId: SHARED_MULTI_SESSION } : {}),
			autoSuspendSeconds: parsedSuspend,
			workspaceDir: trimmedWorkspace,
		};
		return { kind: "ready", input, name: proposedName };
	}, [
		mode,
		trimmedId,
		trimmedName,
		trimmedTemplate,
		trimmedSnapshot,
		pickedSize,
		sessionMode,
		parsedLabels,
		parsedSuspend,
		validSuspend,
		trimmedWorkspace,
		proposedName,
		t,
	]);

	return (
		<Stack data-instabox-make="" gap="medium">
			<RowList>
				<PickRow
					data={{ "data-instabox-mode": mode }}
					label={t("modeLabel")}
					onPick={blocked ? undefined : (value) => setMode(value === "attach" ? "attach" : "provision")}
					options={MODE_OPTIONS}
					value={mode}
				/>
				{mode === "attach" ? (
					<InputRow
						data={{ "data-instabox-field": "machineId" }}
						label={t("machineIdLabel")}
						onChange={blocked ? () => {} : setMachineId}
						placeholder="m_..."
						value={machineId}
					/>
				) : (
					<>
						<InputRow
							data={{ "data-instabox-field": "machineName" }}
							label={t("machineNameLabel")}
							onChange={blocked ? () => {} : setMachineName}
							placeholder="dev-box-1"
							value={machineName}
						/>
						<PickRow
							data={{ "data-instabox-field": "templatePreset" }}
							label={t("templateLabel")}
							onPick={blocked ? undefined : setTemplatePreset}
							options={TEMPLATE_OPTIONS}
							value={templatePreset}
						/>
						{templatePreset === "custom" ? (
							<InputRow
								data={{ "data-instabox-field": "template" }}
								label="Custom template ID"
								onChange={blocked ? () => {} : setCustomTemplate}
								placeholder={DEFAULT_TEMPLATE}
								value={customTemplate}
							/>
						) : null}
						<InputRow
							data={{ "data-instabox-field": "snapshotId" }}
							label={t("snapshotLabel")}
							onChange={blocked ? () => {} : setSnapshotId}
							placeholder="snap_... (optional; overrides template)"
							value={snapshotId}
						/>
						<PickRow
							data={{ "data-instabox-field": "size" }}
							label="Size"
							onPick={blocked ? undefined : setSize}
							options={SIZE_OPTIONS}
							value={size}
						/>
						<InputRow
							data={{ "data-instabox-field": "labels" }}
							label="Labels"
							onChange={blocked ? () => {} : setLabelsText}
							placeholder="env=dev project=api (optional)"
							value={labelsText}
						/>
					</>
				)}
				<PickRow
					data={{ "data-instabox-field": "sessionMode" }}
					label="Thread access"
					onPick={blocked ? undefined : (value) => setSessionMode(value === "dedicated" ? "dedicated" : "shared")}
					options={SESSION_MODE_OPTIONS}
					value={sessionMode}
				/>
				<InputRow
					data={{ "data-instabox-field": "autoSuspend" }}
					label={t("autoSuspendLabel")}
					onChange={blocked ? () => {} : setAutoSuspend}
					placeholder="600"
					value={autoSuspend}
				/>
				<InputRow
					data={{ "data-instabox-field": "workspaceDir" }}
					label={t("workspaceDirLabel")}
					onChange={blocked ? () => {} : setWorkspaceDir}
					placeholder={DEFAULT_WORKSPACE_DIR}
					value={workspaceDir}
				/>
			</RowList>
			<RowNote>
				<Text>
					Passive reads never wake a suspended InstaBox VM. Wake explicitly or run an authorized VM-bound agent
					tool.
				</Text>
			</RowNote>
		</Stack>
	);
}
