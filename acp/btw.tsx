// Isolated Side Chat (BTW) drawer for ACP sessions: lets the user ask side questions using any native Pi/Bifrost
// model seeded with a read-only digest of the ACP transcript and folder, without polluting the ACP agent's context.

import { Button } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ErrorLine, useAction, useHeld, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { firstOffered, ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useEffect, useEffectEvent, useState } from "react";
import { MyTriage } from "../ascend/contract.ts";
import { usePi } from "../shared/sessions/sessions.ts";
import { MainTalk } from "../shared/sessions/talk.tsx";
import type { AcpSessionState } from "./contract.ts";
import styles from "./web.module.css";

const LINKS = ["btwLinks"] as const;
const NO_READ = [] as const;

type PendingFirst = { readonly btw: SessionId; readonly text: string };

function buildAcpBtwPrompt(args: {
	readonly question: string;
	readonly includeContext: boolean;
	readonly session: AcpSessionState;
	readonly isRefresh?: boolean;
}): string {
	const header = args.isRefresh
		? "[Updated read-only snapshot from the main ACP session]"
		: "[Isolated side chat (BTW) for an ACP session — answer directly without modifying the main session]";
	const lines: string[] = [header];
	if (args.includeContext) {
		lines.push(`Harness: ${args.session.harness} · Model: ${args.session.model || "default"}`);
		if (args.session.folder) lines.push(`Working folder: ${args.session.folder}`);
		const recent = args.session.transcript.slice(-8);
		if (recent.length > 0) {
			lines.push("Recent turns:");
			for (const turn of recent) {
				const snippet = turn.text.trim().slice(0, 500);
				if (!snippet) continue;
				lines.push(`- ${turn.role === "user" ? "User" : "Assistant"}: ${snippet}`);
			}
		}
	}
	if (args.question.trim()) {
		lines.push("", `Side question: ${args.question.trim()}`);
	}
	return lines.join("\n").slice(0, 6000);
}

export function AcpBtwDrawer({
	thing,
	workspace,
	session,
	onClose,
}: {
	readonly thing: string;
	readonly workspace: WorkspaceId;
	readonly session: AcpSessionState;
	readonly onClose: () => void;
}) {
	const pi = usePi();
	const targetWs = workspace !== PI_WORKSPACE ? workspace : pi;
	const parentKey = thing as SessionId;
	const links = useHeld(MyTriage, {}, LINKS);
	const mine = links.kind === "ready" ? links.held : undefined;
	const linkAction = useAction(mine);
	const [localBtw, setLocalBtw] = useState<SessionId>();
	const linkedBtw = mine?.data.btwLinks.find((l) => l.parent === parentKey)?.btw;
	const existingBtw = linkedBtw ?? localBtw;

	const [includeContext, setIncludeContext] = useState(true);
	const root = useWorkspace(targetWs, NO_READ);
	const offered = useSessionModels(
		existingBtw === undefined && targetWs !== PI_WORKSPACE ? targetWs : undefined,
		"new",
	);
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const [pickedModel, setPickedModel] = useState<ModelChoice | null>();
	const model = pickedModel === undefined ? firstOffered(models) : pickedModel;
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

	const submitPending = useEffectEvent(async (job: PendingFirst) => {
		if (btwConv.kind !== "ready" || btwConv.held.can.send === undefined) return;
		setPendingFirst(undefined);
		await action.run((ctx) =>
			btwConv.held.can.send!.submit(
				{ parts: [job.text], whenBusy: "followUp", requestId: `acp-btw-init-${job.btw}-${Date.now()}` },
				ctx,
			),
		);
	});

	useEffect(() => {
		if (pendingFirst && existingBtw === pendingFirst.btw && btwConv.kind === "ready") {
			void submitPending(pendingFirst);
		}
	}, [pendingFirst, existingBtw, btwConv.kind]);

	const setBtwLink = async (btw?: SessionId) => {
		if (mine !== undefined) {
			await linkAction.run((ctx) =>
				mine.plain.setBtw(btw === undefined ? { parent: parentKey } : { parent: parentKey, btw }, ctx),
			);
		}
		setLocalBtw(btw);
	};

	const startBtw = async () => {
		const trimmed = question.trim();
		if (!trimmed || make === undefined || model === null || model === undefined) return;
		const seeded = buildAcpBtwPrompt({ question: trimmed, includeContext, session });
		const created = await action.run((ctx) =>
			make.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					name: `BTW · ACP ${session.harness}`,
					input: { shared: false, model },
				},
				ctx,
			),
		);
		if (created.kind !== "done") return;
		const btwId = sessionOf(created.value.workspace);
		await setBtwLink(btwId);
		setQuestion("");
		setSyncNote(undefined);
		setPendingFirst({ btw: btwId, text: seeded });
	};

	const syncLatest = async () => {
		if (existingBtw === undefined || btwConv.kind !== "ready" || btwConv.held.can.send === undefined) return;
		const digest = buildAcpBtwPrompt({ question: "", includeContext: true, session, isRefresh: true });
		const res = await action.run((ctx) =>
			btwConv.held.can.send!.submit(
				{ parts: [digest], whenBusy: "followUp", requestId: `acp-btw-sync-${existingBtw}-${Date.now()}` },
				ctx,
			),
		);
		if (res.kind === "done") setSyncNote("Synced latest ACP turns");
	};

	const resetBtw = async () => {
		const old = existingBtw;
		await setBtwLink(undefined);
		setPendingFirst(undefined);
		setSyncNote(undefined);
		if (old && move !== undefined) {
			await action.run((ctx) => move.archiveWorkspace({ workspace: old, archived: true }, ctx));
		}
	};

	return (
		<section className={styles.btwDrawer} data-acp-btw="">
			<div className={styles.spaceBetween}>
				<div>
					<strong>Side chat (BTW)</strong>{" "}
					<span className={styles.muted}>
						{syncNote ?? "Isolated Pi side chat · zero pollution to ACP transcript"}
					</span>
				</div>
				<div className={styles.row}>
					{existingBtw ? (
						<>
							<button
								className={styles.action}
								disabled={action.pending || btwConv.kind !== "ready"}
								onClick={() => void syncLatest()}
								type="button"
							>
								Sync context
							</button>
							<button
								className={styles.action}
								disabled={action.pending}
								onClick={() => void resetBtw()}
								type="button"
							>
								Clear / New
							</button>
						</>
					) : null}
					<button className={styles.action} onClick={onClose} type="button">
						Close
					</button>
				</div>
			</div>

			{existingBtw ? (
				<div className={styles.btwTalk}>
					<MainTalk session={existingBtw} />
				</div>
			) : (
				<form
					className={styles.btwForm}
					onSubmit={(e) => {
						e.preventDefault();
						void startBtw();
					}}
				>
					<textarea
						aria-label="Side question"
						className={styles.textarea}
						onChange={(e) => setQuestion(e.currentTarget.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
								e.preventDefault();
								void startBtw();
							}
						}}
						placeholder="Ask a quick side question without interrupting or polluting this ACP thread…"
						rows={2}
						value={question}
					/>
					<div className={styles.spaceBetween}>
						<div className={styles.row}>
							{models ? (
								<ModelPicker
									onChange={(next) => setPickedModel(next)}
									models={models}
									variant="ghost"
									value={model ?? null}
								/>
							) : null}
							<label className={styles.inlineCheck}>
								<input
									checked={includeContext}
									onChange={(e) => setIncludeContext(e.currentTarget.checked)}
									type="checkbox"
								/>
								Include recent ACP turns
							</label>
						</div>
						<Button disabled={!question.trim() || !model || !make} pending={action.pending} type="submit">
							Ask BTW
						</Button>
					</div>
				</form>
			)}
			<ErrorLine
				text={action.error ?? linkAction.error ?? (offered.kind === "failed" ? offered.error : undefined)}
			/>
		</section>
	);
}
