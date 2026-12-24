// The questions a session's menu and the top-left `+` menu ask: rename, move, delete, group, new project, new ACP session.

import { Button, Input } from "@earendil-works/elanor-react";
import type { SessionId, ThingId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { AgentConversation, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddThing,
	ConfirmSheet,
	ErrorLine,
	ManageDialog,
	MoveDialog,
	SheetFrame,
	useAction,
	useHeld,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { SessionLocation, usePlaceActs } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useEffectEvent, useState } from "react";
import { AcpSessionKind } from "../acp/contract.ts";
import type { Session } from "../shared/sessions/sessions.ts";
import type { AcpSessionItem } from "./acp-sessions.tsx";
import styles from "./ascend.module.css";
import { COLORS, type SessionGroup } from "./contract.ts";
import {
	type ExportMessage,
	extractAcpExportMessages,
	extractPiExportMessages,
	formatTranscriptHtml,
	formatTranscriptMarkdown,
	safeFilename,
	triggerDownload,
} from "./export.ts";
import { HandoffSheet } from "./handoff.tsx";
import { acpSpot, HOME, shownAcp, shownSession } from "./route.ts";
import type { Shell } from "./shell.tsx";
import { SmartSettings } from "./smart-settings.tsx";

/** `group`: `id` one to change, else a new one, for `session` if one was meant. `project`/`acp`: create upfront at Pi. */
export type Asked =
	| {
			readonly kind: "rename" | "move" | "move-project" | "share" | "delete" | "labels" | "handoff" | "export";
			readonly session: SessionId;
	  }
	| {
			readonly kind: "acp-rename" | "acp-move-project" | "acp-share" | "acp-delete" | "acp-labels" | "acp-export";
			readonly acp: ThingId;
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
	if ("acp" in asked) {
		const item = shell.acpSessions.find(({ id }) => id === asked.acp);
		if (item === undefined) return null;
		switch (asked.kind) {
			case "acp-rename":
				return <AcpRenameSheet item={item} onClose={onClose} />;
			case "acp-share":
				return <ManageDialog onClose={onClose} thing={item.id} workspace={item.workspace} />;
			case "acp-move-project":
				return (
					<MoveDialog
						from={item.workspace}
						kind={AcpSessionKind.name}
						moving="thing"
						name={item.name}
						onClose={onClose}
						onMoved={(to) => {
							if (shownAcp(shell.spot, shell.pi)?.thing === item.id) shell.go(acpSpot(item.id, to));
						}}
						thing={item.id}
					/>
				);
			case "acp-delete":
				return <AcpDeleteSheet item={item} onClose={onClose} shell={shell} />;
			case "acp-labels":
				return (
					<LabelsSheet id={item.id as unknown as SessionId} name={item.name} onClose={onClose} shell={shell} />
				);
			case "acp-export":
				return <AcpExportSheet item={item} onClose={onClose} />;
		}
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
			return <LabelsSheet id={session.id} name={session.name} onClose={onClose} shell={shell} />;
		case "handoff":
			return <HandoffSheet onClose={onClose} session={session} shell={shell} />;
		case "export":
			return <PiExportSheet onClose={onClose} session={session} />;
	}
}

const EXPORT_NO_READ = [] as const;
const EXPORT_ACP_READ = ["session"] as const;

function PiExportSheet({ session, onClose }: { readonly session: Session; readonly onClose: () => void }) {
	const conv = useHeld(AgentConversation, { session: session.id, conversation: ROOT_MAIN }, EXPORT_NO_READ);
	const readEntries = conv.kind === "ready" ? conv.held.can.read?.entries : undefined;
	const action = useAction();
	const [messages, setMessages] = useState<readonly ExportMessage[] | null>(null);
	const [copied, setCopied] = useState(false);

	const loadEntries = useEffectEvent(async () => {
		if (readEntries === undefined) return;
		const res = await action.run(async (ctx) => {
			const all: unknown[] = [];
			let minEntry: number | undefined;
			for (let p = 0; p < 10; p++) {
				const page = await readEntries(
					{ order: "ascending", limit: 100, ...(minEntry !== undefined ? { minEntry: minEntry as never } : {}) },
					ctx,
				);
				all.push(...page.items);
				if (!page.more || page.items.length === 0) break;
				const last = page.items.at(-1) as { id?: number; entry?: number } | undefined;
				const nextId =
					typeof last?.id === "number"
						? last.id + 1
						: typeof last?.entry === "number"
							? last.entry + 1
							: undefined;
				if (nextId === undefined) break;
				minEntry = nextId;
			}
			return all;
		});
		if (res.kind === "done") {
			setMessages(extractPiExportMessages(res.value));
		}
	});

	useEffect(() => {
		if (readEntries === undefined) return;
		void loadEntries();
	}, [readEntries]);

	return (
		<ExportBody
			copied={copied}
			error={action.error}
			loading={messages === null}
			messages={messages ?? []}
			name={session.name}
			onClose={onClose}
			onCopied={() => setCopied(true)}
		/>
	);
}

function AcpExportSheet({ item, onClose }: { readonly item: AcpSessionItem; readonly onClose: () => void }) {
	const hold = useHeld(AcpSessionKind.contract, { workspace: item.workspace, thing: item.id }, EXPORT_ACP_READ);
	const [copied, setCopied] = useState(false);
	const loading = hold.kind === "loading";
	const messages = hold.kind === "ready" ? extractAcpExportMessages(hold.held.data.session.transcript) : [];
	return (
		<ExportBody
			copied={copied}
			error={hold.kind === "failed" ? hold.error : undefined}
			loading={loading}
			messages={messages}
			name={item.name}
			onClose={onClose}
			onCopied={() => setCopied(true)}
		/>
	);
}

function ExportBody({
	name,
	messages,
	loading,
	error,
	copied,
	onCopied,
	onClose,
}: {
	readonly name: string;
	readonly messages: readonly ExportMessage[];
	readonly loading: boolean;
	readonly error?: string;
	readonly copied: boolean;
	readonly onCopied: () => void;
	readonly onClose: () => void;
}) {
	const downloadMd = () => {
		triggerDownload(
			safeFilename(name, "md"),
			formatTranscriptMarkdown(name, messages),
			"text/markdown;charset=utf-8",
		);
	};
	const downloadHtml = () => {
		triggerDownload(safeFilename(name, "html"), formatTranscriptHtml(name, messages), "text/html;charset=utf-8");
	};
	const copyMd = () => {
		void navigator.clipboard?.writeText(formatTranscriptMarkdown(name, messages)).then(() => onCopied());
	};
	return (
		<SheetFrame onClose={onClose} title={`Export · ${name}`}>
			<div className={styles.sheet} data-ascend-export="">
				<p className={styles.sheetWords}>
					{loading
						? "Reading transcript…"
						: `${messages.length} ${messages.length === 1 ? "message" : "messages"} ready to export as Markdown or standalone HTML.`}
				</p>
				<div className={styles.sheetFoot}>
					<Button disabled={loading || messages.length === 0} onClick={downloadMd} type="button">
						Download .md
					</Button>
					<Button
						disabled={loading || messages.length === 0}
						hierarchy="secondary"
						onClick={downloadHtml}
						type="button"
					>
						Download .html
					</Button>
					<Button disabled={loading || messages.length === 0} hierarchy="secondary" onClick={copyMd} type="button">
						{copied ? "Copied!" : "Copy Markdown"}
					</Button>
				</div>
				<ErrorLine text={error} />
			</div>
		</SheetFrame>
	);
}

function MoveProjectSheet({ session, onClose }: { readonly session: Session; readonly onClose: () => void }) {
	const acts = usePlaceActs(session.id);
	if (acts === undefined) return null;
	return (
		<MoveDialog kind={acts.kind} moving="workspace" onClose={onClose} parent={acts.parent} workspace={session.id} />
	);
}

function LabelsSheet({
	id,
	name,
	shell,
	onClose,
}: {
	readonly id: SessionId;
	readonly name: string;
	readonly shell: Shell;
	readonly onClose: () => void;
}) {
	const { triage } = shell;
	const [settings, setSettings] = useState(false);
	const current = triage.labelsOf.get(id) ?? [];
	// Keep unsaved edits without overwriting labels applied from the history preview.
	const [changes, setChanges] = useState(new Map<string, boolean>());
	const selected = [...new Set([...current, ...changes.keys()])].filter((label) => changes.get(label) !== false);
	const mark = (labels: string[], checked: boolean) =>
		setChanges((before) => {
			const next = new Map(before);
			for (const label of labels) next.set(label, checked);
			return next;
		});
	const [draft, setDraft] = useState("");
	const known = [...new Set([...triage.allLabels, ...selected])].sort((a, b) => a.localeCompare(b));
	const toggle = (label: string) => mark([label], !selected.includes(label));
	const addDraft = () => {
		const parts = draft
			.split(",")
			.map((part) => part.trim().replace(/^#+/, "").slice(0, 32))
			.filter(Boolean);
		if (parts.length === 0) return;
		const seen = new Set(selected.map((one) => one.toLowerCase()));
		mark(
			parts.filter((part) => {
				if (seen.has(part.toLowerCase())) return false;
				seen.add(part.toLowerCase());
				return true;
			}),
			true,
		);
		setDraft("");
	};
	const save = () => {
		const pending = draft
			.split(",")
			.map((part) => part.trim().replace(/^#+/, "").slice(0, 32))
			.filter(Boolean);
		const combined = [...selected, ...pending];
		triage.setLabels(id, combined);
		onClose();
	};
	if (settings)
		return (
			<SheetFrame onClose={onClose} title="Smart titles & labels">
				<SmartSettings shell={shell} known={known} back={() => setSettings(false)} />
			</SheetFrame>
		);
	return (
		<SheetFrame onClose={onClose} title={`Labels · ${name}`}>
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
					<Button type="button" hierarchy="secondary" onClick={() => setSettings(true)}>
						Smart titles &amp; labels…
					</Button>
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

function AcpRenameSheet({ item, onClose }: { readonly item: AcpSessionItem; readonly onClose: () => void }) {
	const own = useWorkspace(item.workspace, NO_READ);
	const rename = own.kind === "ready" ? own.held.can.rename : undefined;
	const action = useAction();
	const [name, setName] = useState(item.name);
	const save = async () => {
		if (rename === undefined) return;
		const result = await action.run((ctx) => rename.renameThing({ thing: item.id, name: name.trim() }, ctx));
		if (result.kind === "done") onClose();
	};
	return (
		<SheetFrame onClose={onClose} title="Rename ACP session">
			<form
				className={styles.sheet}
				onSubmit={(event) => {
					event.preventDefault();
					void save();
				}}
			>
				<Input
					aria-label="The ACP session's name"
					autoFocus
					onChange={(event) => setName(event.currentTarget.value)}
					value={name}
				/>
				<Button
					disabled={rename === undefined || name.trim() === "" || name.trim() === item.name}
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

function AcpDeleteSheet({
	item,
	shell,
	onClose,
}: {
	readonly item: AcpSessionItem;
	readonly shell: Shell;
	readonly onClose: () => void;
}) {
	const above = useWorkspace(item.workspace, NO_READ);
	const move = above.kind === "ready" ? above.held.can.move : undefined;
	if (move === undefined) return null;
	return (
		<ConfirmSheet
			act="Delete"
			data={{ "data-ascend-acp-delete": item.id }}
			onClose={onClose}
			onConfirm={async (ctx) => {
				await move.removeThing({ thing: item.id }, ctx);
				if (shownAcp(shell.spot, shell.pi)?.thing === item.id) shell.go(HOME);
			}}
			text="Its ACP transcript and state go for good. Files changed in the working folder stay."
			title={`Delete “${item.name}”?`}
		/>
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
