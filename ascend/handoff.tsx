// Previewable cross-model / cross-machine handoff ("Continue with…"):
// Reads the source session's transcript (permission-checked), builds an editable compact digest reusing
// `extractBtwDigestLines`, lets the user pick a target model & machine/folder, creates a fresh linked session,
// and delivers the edited handoff prompt cleanly without mutating the original session.

import { Button, Input } from "@earendil-works/elanor-react";
import { type SessionId, sessionOf } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	AgentConversation,
	type LocationChoice,
	ROOT_MAIN,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import { ErrorLine, SheetFrame, useAction, useHeld, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { firstOffered, ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { LocationPicker, useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Session } from "../shared/sessions/sessions.ts";
import styles from "./ascend.module.css";
import { buildHandoffDraft } from "./btw-digest.ts";
import { sessionSpot } from "./route.ts";
import type { Shell } from "./shell.tsx";

const NO_READ = [] as const;

export function HandoffSheet({
	session,
	shell: { pi, go, triage },
	onClose,
}: {
	readonly session: Session;
	readonly shell: Shell;
	readonly onClose: () => void;
}) {
	const offered = useSessionModels(session.project, "new");
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const loc = useConversationLocation(session.id, ROOT_MAIN);
	const parentPlace = useWorkspace(session.project, NO_READ);
	const make = parentPlace.kind === "ready" ? parentPlace.held.can.make : undefined;
	const sourceConv = useHeld(AgentConversation, { session: session.id, conversation: ROOT_MAIN }, NO_READ);
	const readEntries = sourceConv.kind === "ready" ? sourceConv.held.can.read?.entries : undefined;

	const [title, setTitle] = useState(() => `Continue: ${session.name}`.slice(0, 80));
	const [pickedModel, setPickedModel] = useState<ModelChoice | null>();
	const [pickedLocation, setPickedLocation] = useState<LocationChoice | null | undefined>(undefined);
	const [draft, setDraft] = useState("");
	const [edited, setEdited] = useState(false);
	const [createdSession, setCreatedSession] = useState<SessionId>();
	const action = useAction();
	const loadAction = useAction();

	const model = pickedModel === undefined ? firstOffered(models) : pickedModel;
	const sourceLoc = loc.kind === "ready" ? loc.chosen : null;
	const defaultChoice: LocationChoice | null = sourceLoc === null ? null : { kind: "folder", location: sourceLoc };
	const effectiveLocation = pickedLocation !== undefined ? pickedLocation : defaultChoice;

	const loadDraft = useEffectEvent(async () => {
		if (edited) return;
		let entries: readonly unknown[] = [];
		if (readEntries !== undefined) {
			const res = await loadAction.run((ctx) => readEntries({ order: "descending", limit: 40 }, ctx));
			if (res.kind === "done") entries = res.value.items.toReversed();
		}
		setDraft(
			buildHandoffDraft({
				sessionName: session.name,
				folder: sourceLoc?.folder,
				entries,
			}),
		);
	});

	useEffect(() => {
		if (sourceConv.kind !== "ready" || edited) return;
		void loadDraft();
	}, [sourceConv.kind, edited]);

	const launchHandoff = async () => {
		if (make === undefined || model === null || model === undefined || draft.trim() === "") return;
		const res = await action.run((ctx) =>
			make.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					name: title.trim() || `Continue: ${session.name}`,
					input: {
						shared: false,
						model,
						...(effectiveLocation === null ? {} : { location: effectiveLocation }),
					},
				},
				ctx,
			),
		);
		if (res.kind !== "done") return;
		const nextId = sessionOf(res.value.workspace);
		// Preserve group association so the handoff lands neatly in the same Space.
		const sourceGroup = triage.of.get(session.id)?.group ?? "";
		if (sourceGroup !== "") {
			void triage.set({ session: nextId, group: sourceGroup });
		}
		setCreatedSession(nextId);
	};

	return (
		<SheetFrame onClose={onClose} title="Continue with…">
			<div className={styles.sheet} data-ascend-handoff="">
				{createdSession !== undefined ? (
					<DeliverHandoff
						draft={draft.trim()}
						onDone={() => {
							onClose();
							go(sessionSpot(createdSession));
						}}
						sessionId={createdSession}
					/>
				) : (
					<>
						<p className={styles.sheetWords}>
							Start a fresh session seeded with context from <b>{session.name}</b>. The original session stays
							untouched.
						</p>
						<div className={styles.field}>
							<span>New session title</span>
							<Input
								aria-label="New session title"
								onChange={(event) => setTitle(event.currentTarget.value)}
								value={title}
							/>
						</div>
						<div className={styles.field}>
							<span>Target model</span>
							<ModelPicker models={models} onChange={setPickedModel} value={model ?? null} variant="ghost" />
						</div>
						<div className={styles.field}>
							<span>Target machine & folder</span>
							<LocationPicker
								look="phrase"
								onChange={(next) => setPickedLocation(next)}
								takes="choice"
								value={effectiveLocation}
								workspace={pi}
							/>
						</div>
						<label className={styles.field}>
							<span>Handoff prompt (preview & edit before sending)</span>
							<textarea
								className={styles.acpTextarea}
								onChange={(event) => {
									setEdited(true);
									setDraft(event.currentTarget.value);
								}}
								placeholder="Loading recent context from source session…"
								rows={9}
								value={draft}
							/>
						</label>
						<ErrorLine
							text={
								action.error ??
								loadAction.error ??
								(offered.kind === "failed" ? offered.error : undefined) ??
								(parentPlace.kind === "failed" ? parentPlace.error : undefined)
							}
						/>
						<div className={styles.sheetActions}>
							<Button density="compact" hierarchy="tertiary" onClick={onClose} type="button">
								Cancel
							</Button>
							<Button
								density="compact"
								disabled={make === undefined || model === null || model === undefined || draft.trim() === ""}
								hierarchy="primary"
								onClick={() => void launchHandoff()}
								pending={action.pending}
								type="button"
							>
								Start handoff
							</Button>
						</div>
					</>
				)}
			</div>
		</SheetFrame>
	);
}

function DeliverHandoff({
	sessionId,
	draft,
	onDone,
}: {
	readonly sessionId: SessionId;
	readonly draft: string;
	readonly onDone: () => void;
}) {
	const feed = useHeld(AgentConversation, { session: sessionId, conversation: ROOT_MAIN }, NO_READ);
	const send = feed.kind === "ready" ? feed.held.can.send : undefined;
	const action = useAction();
	const begun = useRef(false);

	const submit = useEffectEvent(async (call: NonNullable<typeof send>) => {
		if (begun.current) return;
		begun.current = true;
		const res = await action.run((ctx) =>
			call.submit({ parts: [draft], whenBusy: "followUp", requestId: `ascend-handoff-${sessionId}` }, ctx),
		);
		if (res.kind === "done") onDone();
		else begun.current = false;
	});

	useEffect(() => {
		if (send !== undefined) void submit(send);
	}, [send]);

	const error = action.error ?? (feed.kind === "failed" ? feed.error : undefined);
	return (
		<div className={styles.sheet}>
			<p className={styles.sheetWords}>
				{error === undefined
					? "Sending handoff prompt to the new session…"
					: "New session created, but sending failed."}
			</p>
			<ErrorLine text={error} />
			{error !== undefined ? (
				<div className={styles.sheetActions}>
					<Button density="compact" hierarchy="tertiary" onClick={onDone} type="button">
						Open session anyway
					</Button>
					{send !== undefined ? (
						<Button
							density="compact"
							hierarchy="primary"
							onClick={() => void submit(send)}
							pending={action.pending}
							type="button"
						>
							Retry sending
						</Button>
					) : null}
				</div>
			) : null}
		</div>
	);
}
