// The questions a session's menu and the top-left `+` menu ask: rename, move, delete, group, new project, new ACP session.

import { Button, Input } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	AddThing,
	ConfirmSheet,
	ErrorLine,
	ManageDialog,
	MoveDialog,
	SheetFrame,
	useAction,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { SessionLocation, usePlaceActs } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import { AcpSessionKind } from "../acp/contract.ts";
import type { Session } from "../shared/sessions/sessions.ts";
import styles from "./ascend.module.css";
import { COLORS, type SessionGroup } from "./contract.ts";
import { HandoffSheet } from "./handoff.tsx";
import { acpSpot, HOME, shownSession } from "./route.ts";
import type { Shell } from "./shell.tsx";

/** `group`: `id` one to change, else a new one, for `session` if one was meant. `project`/`acp`: create upfront at Pi. */
export type Asked =
	| {
			readonly kind: "rename" | "move" | "move-project" | "share" | "delete" | "labels" | "handoff";
			readonly session: SessionId;
	  }
	| { readonly kind: "group"; readonly id?: string; readonly session?: SessionId }
	| { readonly kind: "project" }
	| { readonly kind: "acp" };

const MAKE_PROJECT = { kind: Project.name } as const;
const MAKE_ACP = { kind: AcpSessionKind.name } as const;

export function Dialogs({
	shell,
	asked,
	onClose,
}: {
	readonly shell: Shell;
	readonly asked: Asked | undefined;
	readonly onClose: () => void;
}) {
	if (asked === undefined) return null;
	if (asked.kind === "project") {
		return <AddThing onAdded={onClose} onClose={onClose} opens start={MAKE_PROJECT} workspace={shell.pi} />;
	}
	if (asked.kind === "acp") {
		return (
			<AddThing
				onAdded={(added) => {
					onClose();
					if (added.kind === "thing") shell.go(acpSpot(added.thing, shell.pi));
				}}
				onClose={onClose}
				opens
				start={MAKE_ACP}
				workspace={shell.pi}
			/>
		);
	}
	if (asked.kind === "group") {
		const group = shell.triage.groups.find(({ id }) => id === asked.id);
		return <GroupSheet group={group} onClose={onClose} session={asked.session} shell={shell} />;
	}
	const session = shell.sessions.rows.find(({ id }) => id === asked.session);
	if (session === undefined) return null;
	switch (asked.kind) {
		case "rename":
			return <RenameSheet onClose={onClose} session={session} />;
		case "share":
			return <ManageDialog onClose={onClose} workspace={session.id} />;
		case "move-project":
			return <MoveProjectSheet onClose={onClose} session={session} />;
		case "move":
			return (
				<SheetFrame onClose={onClose} title="Machine and folder">
					<div className={styles.sheet}>
						<p className={styles.sheetWords}>
							<b>{session.name}</b> works in:
						</p>
						<SessionLocation session={session.id} />
						<p className={styles.quietLine}>A change counts from its agent's next step.</p>
					</div>
				</SheetFrame>
			);
		case "delete":
			return <DeleteSheet onClose={onClose} session={session} shell={shell} />;
		case "labels":
			return <LabelsSheet onClose={onClose} session={session} shell={shell} />;
		case "handoff":
			return <HandoffSheet onClose={onClose} session={session} shell={shell} />;
	}
}

function MoveProjectSheet({ session, onClose }: { readonly session: Session; readonly onClose: () => void }) {
	const acts = usePlaceActs(session.id);
	if (acts === undefined) return null;
	return (
		<MoveDialog kind={acts.kind} moving="workspace" onClose={onClose} parent={acts.parent} workspace={session.id} />
	);
}

function LabelsSheet({
	session,
	shell: { triage },
	onClose,
}: {
	readonly session: Session;
	readonly shell: Shell;
	readonly onClose: () => void;
}) {
	const [selected, setSelected] = useState<string[]>(() => [...(triage.labelsOf.get(session.id) ?? [])]);
	const [draft, setDraft] = useState("");
	const known = [...new Set([...triage.allLabels, ...selected])].sort((a, b) => a.localeCompare(b));
	const toggle = (label: string) =>
		setSelected((current) =>
			current.includes(label) ? current.filter((one) => one !== label) : [...current, label],
		);
	const addDraft = () => {
		const parts = draft
			.split(",")
			.map((part) => part.trim().replace(/^#+/, "").slice(0, 32))
			.filter(Boolean);
		if (parts.length === 0) return;
		setSelected((current) => {
			const seen = new Set(current.map((one) => one.toLowerCase()));
			const next = [...current];
			for (const part of parts) {
				if (!seen.has(part.toLowerCase())) {
					seen.add(part.toLowerCase());
					next.push(part);
				}
			}
			return next;
		});
		setDraft("");
	};
	const save = () => {
		const pending = draft
			.split(",")
			.map((part) => part.trim().replace(/^#+/, "").slice(0, 32))
			.filter(Boolean);
		const combined = [...selected, ...pending];
		triage.setLabels(session.id, combined);
		onClose();
	};
	return (
		<SheetFrame onClose={onClose} title={`Labels · ${session.name}`}>
			<form
				className={styles.sheet}
				data-ascend-labels=""
				onSubmit={(event) => {
					event.preventDefault();
					save();
				}}
			>
				<div className={styles.wallpaperUrlRow}>
					<Input
						aria-label="New label"
						autoFocus
						onChange={(event) => setDraft(event.currentTarget.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter" && draft.trim() !== "") {
								event.preventDefault();
								addDraft();
							}
						}}
						placeholder="Add label (e.g. urgent, backend)…"
						value={draft}
					/>
					<Button
						density="compact"
						disabled={draft.trim() === ""}
						hierarchy="secondary"
						onClick={addDraft}
						type="button"
					>
						Add
					</Button>
				</div>
				{known.length > 0 ? (
					<div className={styles.labelSheetPills}>
						{known.map((label) => {
							const active = selected.includes(label);
							return (
								<button
									aria-pressed={active}
									className={styles.paletteButton}
									key={label}
									onClick={() => toggle(label)}
									type="button"
								>
									#{label}
								</button>
							);
						})}
					</div>
				) : (
					<p className={styles.quietLine}>No labels yet. Type one above to tag this session.</p>
				)}
				<div className={styles.sheetFoot}>
					<Button type="submit">Save labels</Button>
				</div>
				<ErrorLine text={triage.error} />
			</form>
		</SheetFrame>
	);
}

const NO_READ = [] as const;

function RenameSheet({ session, onClose }: { readonly session: Session; readonly onClose: () => void }) {
	const own = useWorkspace(session.id, NO_READ);
	const rename = own.kind === "ready" ? own.held.can.rename : undefined;
	const action = useAction();
	const [name, setName] = useState(session.name);
	const save = async () => {
		if (rename === undefined) return;
		const result = await action.run((ctx) => rename.setName({ name: name.trim() }, ctx));
		if (result.kind === "done") onClose();
	};
	return (
		<SheetFrame onClose={onClose} title="Rename session">
			<form
				className={styles.sheet}
				onSubmit={(event) => {
					event.preventDefault();
					void save();
				}}
			>
				<Input
					aria-label="The session's name"
					autoFocus
					onChange={(event) => setName(event.currentTarget.value)}
					value={name}
				/>
				<Button
					disabled={rename === undefined || name.trim() === "" || name.trim() === session.name}
					pending={action.pending}
					type="submit"
				>
					Rename
				</Button>
				<ErrorLine text={action.error} />
			</form>
		</SheetFrame>
	);
}

function DeleteSheet({
	session,
	shell,
	onClose,
}: {
	readonly session: Session;
	readonly shell: Shell;
	readonly onClose: () => void;
}) {
	const above = useWorkspace(session.project, NO_READ);
	const move = above.kind === "ready" ? above.held.can.move : undefined;
	if (move === undefined) return null;
	return (
		<ConfirmSheet
			act="Delete"
			data={{ "data-ascend-delete": session.id }}
			onClose={onClose}
			onConfirm={async (ctx) => {
				await move.removeWorkspace({ workspace: session.id }, ctx);
				if (shownSession(shell.spot) === session.id) shell.go(HOME);
			}}
			text="Its conversations go for good. Files it changed stay. To only put it away, archive it."
			title={`Delete “${session.name}”?`}
		/>
	);
}

function GroupSheet({
	shell: { triage, filter, setFilter },
	group,
	session,
	onClose,
}: {
	readonly shell: Shell;
	readonly group: SessionGroup | undefined;
	readonly session: SessionId | undefined;
	readonly onClose: () => void;
}) {
	const [name, setName] = useState(group?.name ?? "");
	const [color, setColor] = useState<SessionGroup["color"]>(group?.color ?? COLORS[4]);
	const save = async () => {
		const id = await triage.saveGroup({ name: name.trim(), color, ...(group === undefined ? {} : { id: group.id }) });
		if (id === undefined) return;
		if (session !== undefined) triage.set({ session, group: id });
		onClose();
	};
	return (
		<SheetFrame onClose={onClose} title={group === undefined ? "New group" : "Edit group"}>
			<form
				className={styles.sheet}
				data-ascend-group=""
				onSubmit={(event) => {
					event.preventDefault();
					void save();
				}}
			>
				<Input
					aria-label="Group name"
					autoFocus
					onChange={(event) => setName(event.currentTarget.value)}
					placeholder="Name"
					value={name}
				/>
				<div className={styles.colors}>
					{COLORS.map((one) => (
						<button
							aria-label={one}
							aria-pressed={one === color}
							key={one}
							onClick={() => setColor(one)}
							type="button"
						>
							<i className={styles.groupDot} data-color={one} />
						</button>
					))}
				</div>
				<div className={styles.sheetFoot}>
					<Button disabled={name.trim() === ""} type="submit">
						{group === undefined ? "Create" : "Save"}
					</Button>
					{group === undefined ? null : (
						<Button
							hierarchy="tertiary"
							onClick={() => {
								triage.dropGroup(group.id);
								if (filter.groups.includes(group.id))
									setFilter({ ...filter, groups: filter.groups.filter((id) => id !== group.id) });
								onClose();
							}}
							semantic="negative"
							type="button"
						>
							Delete group
						</Button>
					)}
				</div>
				<ErrorLine text={triage.error} />
			</form>
		</SheetFrame>
	);
}
