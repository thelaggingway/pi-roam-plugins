// Side chat (BTW) pane contributed into every session's `+` side-pane menu via `SessionParts`:
// Creates a private ephemeral Pi session (hidden from sidebar & Feed via `MyTriage.btwLinks`),
// seeded with a read-only digest of the parent conversation's recent turns + folder — zero
// pollution to the main session's transcript, with full access to your T3 tabbed `ModelPicker`.

import { Button } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type SessionId, sessionOf } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ErrorLine, useAction, useHeld, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { firstOffered, ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { usePi } from "../shared/sessions/sessions.ts";
import { MainTalk } from "../shared/sessions/talk.tsx";
import styles from "./ascend.module.css";
import { buildBtwPrompt } from "./btw-digest.ts";
import { useTriage } from "./use-triage.ts";

const INFO = ["info"] as const;
const NO_READ = [] as const;

type PendingFirst = { readonly btw: SessionId; readonly text: string };

export function BtwSidePane({ session, conversation }: SidePartProps<undefined>) {
	const pi = usePi();
	const triage = useTriage();
	const root = useWorkspace(pi, NO_READ);
	const parentWs = useWorkspace(session, INFO);
	const parentName = parentWs.kind === "ready" ? parentWs.held.data.info.name : "Session";
	const parentConv = useHeld(AgentConversation, { session, conversation: conversation ?? ROOT_MAIN }, NO_READ);
	const loc = useConversationLocation(session, conversation);
	const offered = useSessionModels(pi === PI_WORKSPACE ? undefined : pi, "new");
	const models = offered.kind === "ready" ? offered.rows : undefined;

	const existingBtw = triage.btwOf.get(session);
	const [pickedModel, setPickedModel] = useState<ModelChoice | null>();
	const model = pickedModel === undefined ? firstOffered(models) : pickedModel;
	const [includeContext, setIncludeContext] = useState(true);
	const [question, setQuestion] = useState("");
	const [pendingFirst, setPendingFirst] = useState<PendingFirst>();
	const [syncNote, setSyncNote] = useState<string>();
	const action = useAction();

	const make = root.kind === "ready" ? root.held.can.make : undefined;
	const move = root.kind === "ready" ? root.held.can.move : undefined;
	const btwConv = useHeld(
		AgentConversation,
		existingBtw === undefined ? undefined : { session: existingBtw, conversation: ROOT_MAIN },
		NO_READ,
	);

	const readParentEntries = async (): Promise<readonly unknown[]> => {
		if (parentConv.kind !== "ready" || parentConv.held.can.read === undefined) return [];
		const readRes = await action.run((ctx) =>
			parentConv.held.can.read!.entries({ order: "descending", limit: 30 }, ctx),
		);
		return readRes.kind === "done" ? readRes.value.items.toReversed() : [];
	};

	const startBtw = async () => {
		const trimmed = question.trim();
		if (trimmed === "" || make === undefined || model === null || model === undefined) return;
		const entries = includeContext ? await readParentEntries() : [];
		const chosenLoc = loc.kind === "ready" ? loc.chosen : null;
		const seeded = buildBtwPrompt({
			question: trimmed,
			includeContext,
			sessionName: parentName,
			folder: chosenLoc?.folder,
			entries,
		});
		const created = await action.run((ctx) =>
			make.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					name: `BTW · ${parentName.slice(0, 48)}`,
					input: {
						shared: false,
						model,
						...(chosenLoc === null ? {} : { location: { kind: "folder", location: chosenLoc } }),
					},
				},
				ctx,
			),
		);
		if (created.kind !== "done") return;
		const btwId = sessionOf(created.value.workspace);
		const linked = await triage.setBtw(session, btwId);
		if (!linked) {
			if (move !== undefined) {
				await action.run((ctx) => move.archiveWorkspace({ workspace: btwId, archived: true }, ctx));
			}
			return;
		}
		setQuestion("");
		setSyncNote(undefined);
		setPendingFirst({ btw: btwId, text: seeded });
	};

	const syncLatestContext = async () => {
		if (existingBtw === undefined || btwConv.kind !== "ready" || btwConv.held.can.send === undefined) return;
		const entries = await readParentEntries();
		const chosenLoc = loc.kind === "ready" ? loc.chosen : null;
		const digest = buildBtwPrompt({
			question: "",
			includeContext: true,
			sessionName: parentName,
			folder: chosenLoc?.folder,
			entries,
			isRefresh: true,
		});
		const res = await action.run((ctx) =>
			btwConv.held.can.send!.submit(
				{ parts: [digest], whenBusy: "followUp", requestId: `ascend-btw-sync-${existingBtw}-${Date.now()}` },
				ctx,
			),
		);
		if (res.kind === "done") setSyncNote("Synced latest main context");
	};

	const resetBtw = async () => {
		if (existingBtw === undefined) return;
		setPendingFirst(undefined);
		setSyncNote(undefined);
		await triage.setBtw(session, undefined);
		if (move !== undefined) {
			await action.run((ctx) => move.archiveWorkspace({ workspace: existingBtw, archived: true }, ctx));
		}
	};

	if (existingBtw !== undefined) {
		return (
			<div className={styles.btwPane} data-ascend-btw={existingBtw}>
				<header className={styles.btwHead}>
					<span>
						<b>Side chat (BTW)</b>
						<small>{syncNote ?? "Seeded with main context · isolated from main transcript"}</small>
					</span>
					<div className={styles.btwHeadActions}>
						<Button
							density="compact"
							disabled={btwConv.kind !== "ready" || btwConv.held.can.send === undefined}
							hierarchy="secondary"
							onClick={() => void syncLatestContext()}
							pending={action.pending}
							title="Pull latest turns from the main conversation into this side chat"
							type="button"
						>
							Sync context
						</Button>
						<Button
							density="compact"
							hierarchy="tertiary"
							onClick={() => void resetBtw()}
							pending={action.pending}
							type="button"
						>
							Clear / New
						</Button>
					</div>
				</header>
				<ErrorLine text={action.error ?? triage.error} />
				{pendingFirst !== undefined && pendingFirst.btw === existingBtw ? (
					<SeedFirstMessage
						btw={pendingFirst.btw}
						onSent={() => setPendingFirst(undefined)}
						text={pendingFirst.text}
					/>
				) : null}
				<div className={styles.btwBody}>
					<MainTalk session={existingBtw} />
				</div>
			</div>
		);
	}

	return (
		<div className={styles.btwPane} data-ascend-btw="empty">
			<form
				className={styles.btwStart}
				onSubmit={(event) => {
					event.preventDefault();
					void startBtw();
				}}
			>
				<h3>Side chat (BTW)</h3>
				<p className={styles.quietLine}>
					Ask a quick tangent or sanity check without polluting the main agent's context window.
				</p>
				<textarea
					aria-label="Side chat question"
					className={styles.acpTextarea}
					onChange={(event) => setQuestion(event.currentTarget.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
							event.preventDefault();
							void startBtw();
						}
					}}
					placeholder="Quick question about this session or codebase… (Ctrl/Cmd+Enter)"
					rows={4}
					value={question}
				/>
				<div className={styles.btwControls}>
					<ModelPicker models={models} onChange={setPickedModel} value={model ?? null} variant="ghost" />
					<label className={styles.btwCheck}>
						<input
							checked={includeContext}
							onChange={(event) => setIncludeContext(event.currentTarget.checked)}
							type="checkbox"
						/>
						Include recent context digest
					</label>
					<Button
						density="compact"
						disabled={question.trim() === "" || make === undefined || model === null || model === undefined}
						pending={action.pending}
						type="submit"
					>
						Ask BTW
					</Button>
				</div>
				<ErrorLine text={action.error ?? triage.error ?? (offered.kind === "failed" ? offered.error : undefined)} />
			</form>
		</div>
	);
}

function SeedFirstMessage({
	btw,
	text,
	onSent,
}: {
	readonly btw: SessionId;
	readonly text: string;
	readonly onSent: () => void;
}) {
	const feed = useHeld(AgentConversation, { session: btw, conversation: ROOT_MAIN }, NO_READ);
	const send = feed.kind === "ready" ? feed.held.can.send : undefined;
	const action = useAction();
	const begun = useRef(false);
	const fire = useEffectEvent(async (submit: NonNullable<typeof send>) => {
		if (begun.current) return;
		begun.current = true;
		const res = await action.run((ctx) =>
			submit.submit({ parts: [text], whenBusy: "followUp", requestId: `ascend-btw-${btw}` }, ctx),
		);
		if (res.kind === "done") onSent();
		else begun.current = false;
	});
	useEffect(() => {
		if (send !== undefined) void fire(send);
	}, [send]);
	const error = action.error ?? (feed.kind === "failed" ? feed.error : undefined);
	if (error === undefined) return null;
	return (
		<div className={styles.btwHeadActions}>
			<ErrorLine text={error} />
			{send !== undefined ? (
				<Button
					density="compact"
					hierarchy="secondary"
					onClick={() => void fire(send)}
					pending={action.pending}
					type="button"
				>
					Retry sending
				</Button>
			) : null}
		</div>
	);
}
