// Reusable browsable folder input backed by Pi Roam's native `FolderPicker` sheet (`pi.files`) on ThisDevice.
// Preserves direct typing/pasting while adding a 1-click "Browse…" button that opens the interactive directory browser.

import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { FolderIcon, useComponent, useThings } from "@earendil-works/pi-roam/v1/web";
import { FolderPicker } from "@earendil-works/pi-roam/v1/web/files";
import { useState } from "react";
import { usePi } from "./sessions/sessions.ts";

export function BrowsableFolderInput({
	workspace,
	value,
	onChange,
	placeholder = "/path/to/project",
	disabled = false,
	required = false,
	id,
	className,
	dataAttr,
}: {
	readonly workspace?: WorkspaceId;
	readonly value: string;
	readonly onChange: (next: string) => void;
	readonly placeholder?: string;
	readonly disabled?: boolean;
	readonly required?: boolean;
	readonly id?: string;
	readonly className?: string;
	readonly dataAttr?: Record<string, string>;
}) {
	const pi = usePi();
	const effectiveWs = workspace && workspace !== PI_WORKSPACE ? workspace : pi;
	const Picker = useComponent(FolderPicker);
	const devices = useThings(pi, { kind: ThisDevice });
	const machine = devices.kind === "ready" ? (devices.rows[0]?.thing as MachineId | undefined) : undefined;
	const [open, setOpen] = useState(false);

	const canBrowse = !disabled && Picker !== undefined && machine !== undefined && effectiveWs !== PI_WORKSPACE;

	return (
		<>
			<span style={{ display: "inline-flex", alignItems: "center", gap: 6, width: "100%", minWidth: 0 }}>
				<input
					{...dataAttr}
					className={className}
					disabled={disabled}
					id={id}
					onChange={(e) => onChange(e.currentTarget.value)}
					placeholder={placeholder}
					required={required}
					style={{ flex: "1 1 auto", minWidth: 0 }}
					type="text"
					value={value}
				/>
				{Picker !== undefined ? (
					<button
						aria-label="Browse folders"
						data-folder-browse=""
						disabled={!canBrowse}
						onClick={() => setOpen(true)}
						style={{
							display: "inline-flex",
							alignItems: "center",
							gap: 4,
							flex: "0 0 auto",
							padding: "5px 9px",
							borderRadius: 7,
							border: "1px solid var(--semantic-color-border-secondary, currentColor)",
							background: "var(--semantic-color-background-surface, transparent)",
							color: "inherit",
							font: "inherit",
							fontSize: 12,
							cursor: canBrowse ? "pointer" : "default",
							whiteSpace: "nowrap",
						}}
						title="Browse folders on this device"
						type="button"
					>
						<FolderIcon />
						Browse
					</button>
				) : null}
			</span>
			{open && Picker !== undefined && machine !== undefined && effectiveWs !== PI_WORKSPACE ? (
				<Picker
					machine={machine}
					onClose={() => setOpen(false)}
					onPick={(picked) => {
						onChange(picked);
						setOpen(false);
					}}
					start={value.trim() || undefined}
					workspace={effectiveWs}
				/>
			) : null}
		</>
	);
}
