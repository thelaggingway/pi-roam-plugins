// Web UI for `AcpSessionKind`: creation form, live streaming transcript (text + collapsible thinking +
// tool/diff cards), live permission & elicitation bars, model/thought_level/mode pickers, Stop/Cancel,
// and usage/speed footer.

import { imageLinks, Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, Stack, Text } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	type MakeProps,
	ManageDialog,
	PageConnection,
	type ThingViewProps,
	useAction,
	useComponent,
	useMakeState,
	useMe,
	useRegistry,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { normalizePreviewUrl } from "../ascend/preview-url.ts";
import { ComposerHistoryBridge, pushHistory } from "../composer/history.tsx";
import { acpKey, Presets } from "../composer/presets.ts";
import { BrowseContext, CompleteContext, type Completion } from "../context-hub/contract.web.ts";
import { BrowsableFolderInput } from "../shared/folder-picker.tsx";
import { Activity } from "./activity.tsx";
import { checkFiles, preparePrompt, quoteDraft } from "./attachments.ts";
import { AcpBtwDrawer } from "./btw.tsx";
import {
	type AcpCheckpoint,
	type AcpPendingElicitation,
	type AcpPendingPermission,
	type AcpProviderId,
	AcpProviderKind,
	type AcpSessionInput,
	type AcpSessionKind,
	type AcpTranscriptItem,
} from "./contract.ts";
import { Delegates } from "./delegates.tsx";
import { useFollowUps } from "./follow-ups.tsx";
import { Handoff } from "./handoff.tsx";
import { SessionSheet } from "./session-sheet.tsx";
import styles from "./web.module.css";

export const SESSION_READ = ["session", "localMode"] as const;

const EMPTY_PROVIDER_ROWS: readonly { readonly thing: string; readonly name: string }[] = [];
const LOCAL_MCP_PREF_KEY = "acp.local-mcps.v1";

function readLocalMcpPref(): { names: string[]; machineFile: boolean } {
	try {
		const raw = localStorage.getItem(LOCAL_MCP_PREF_KEY);
		if (!raw) return { names: [], machineFile: false };
		const parsed = JSON.parse(raw) as { names?: unknown; machineFile?: unknown };
		const names = Array.isArray(parsed.names)
			? parsed.names.filter((n): n is string => typeof n === "string").slice(0, 8)
			: [];
		return { names, machineFile: parsed.machineFile === true };
	} catch {
		return { names: [], machineFile: false };
	}
}

function saveLocalMcpPref(names: readonly string[], machineFile: boolean) {
	try {
		localStorage.setItem(LOCAL_MCP_PREF_KEY, JSON.stringify({ names: [...names], machineFile }));
	} catch {
		// Ignore private browsing / storage quota errors.
	}
}

/** Creation form for a new `acp.session`. */
export function AcpSessionMake({ workspace, blocked, onState }: MakeProps<AcpSessionInput>) {
	const providers = useThings(workspace, { kind: AcpProviderKind });
	const rows = providers.kind === "ready" ? providers.rows : EMPTY_PROVIDER_ROWS;
	const [providerId, setProviderId] = useState<string>("");
	const [folder, setFolder] = useState<string>("");
	const providerSelectId = useId();
	const folderInputId = useId();

	const effectiveProviderId = providerId || (rows[0]?.thing ?? "");

	useMakeState(onState, () => {
		if (providers.kind === "loading") return { kind: "waiting" };
		if (!effectiveProviderId) {
			return { kind: "missing", line: "Create an ACP Provider first before starting an ACP Session." };
		}
		if (folder.trim() === "") {
			return { kind: "missing", line: "Enter the working folder path for this ACP session." };
		}
		const chosen = rows.find((r) => r.thing === effectiveProviderId);
		return {
			kind: "ready",
			name: chosen ? `${chosen.name} Session` : "ACP Session",
			input: {
				providerId: effectiveProviderId as AcpProviderId,
				folder: folder.trim(),
			},
		};
	}, [providers.kind, effectiveProviderId, folder, rows]);

	return (
		<Stack gap="small">
			<label className={styles.fieldLabel} htmlFor={providerSelectId}>
				ACP Provider
				<select
					className={styles.select}
					data-acp-session-provider=""
					disabled={blocked || rows.length === 0}
					id={providerSelectId}
					onChange={(e) => setProviderId(e.target.value)}
					value={effectiveProviderId}
				>
					{rows.length === 0 ? (
						<option value="">No ACP providers available</option>
					) : (
						rows.map((r) => (
							<option key={r.thing} value={r.thing}>
								{r.name}
							</option>
						))
					)}
				</select>
			</label>

			<label className={styles.fieldLabel} htmlFor={folderInputId}>
				Working Folder
				<BrowsableFolderInput
					className={styles.input}
					dataAttr={{ "data-acp-session-folder": "" }}
					disabled={blocked}
					id={folderInputId}
					onChange={setFolder}
					placeholder="/path/to/project"
					value={folder}
					workspace={workspace}
				/>
			</label>
		</Stack>
	);
}

/** Main interactive ACP session view. */
export function AcpSessionScreen(props: ThingViewProps<typeof AcpSessionKind, typeof SESSION_READ>) {
	const me = useMe();
	const draftKey =
		me?.kind === "person" && props.held.can.operate ? JSON.stringify([me.person, props.workspace, props.thing]) : "";
	return <Session key={`${props.thing}:${draftKey}`} draftKey={draftKey} {...props} />;
}
function Session({
	thing,
	held,
	workspace,
	draftKey,
}: ThingViewProps<typeof AcpSessionKind, typeof SESSION_READ> & { draftKey: string }) {
	const { session, localMode } = held.data;
	const connection = useRegistry(PageConnection);
	const offline = connection !== undefined && connection !== "connected";
	const [local, setLocal] = useState<{
		names: string[];
		machineFile: boolean;
		receipt: string;
		available: string[];
		servers: { name: string; command: string; args: string[] }[];
		binary: string;
		confirmed: boolean;
	}>();
	const localAction = useAction(held);
	async function reviewLocal(names?: string[], machineFile?: boolean) {
		if (!operate) return;
		setNotice("");
		const useSaved = names === undefined && machineFile === undefined;
		const saved = useSaved ? readLocalMcpPref() : undefined;
		const reqNames = names ?? saved?.names ?? [];
		const reqMachine = machineFile ?? saved?.machineFile ?? false;
		const r = await localAction.run((ctx) => operate.localReview({ names: reqNames, machineFile: reqMachine }, ctx));
		if (r.kind === "done") {
			if (!useSaved) saveLocalMcpPref(reqNames, reqMachine);
			setLocal({ ...r.value, names: reqNames, machineFile: reqMachine, confirmed: false });
		} else if (useSaved && (reqNames.length > 0 || reqMachine)) {
			// Fall back cleanly if a previously saved MCP server is no longer available on this host.
			const fallback = await localAction.run((ctx) => operate.localReview({ names: [], machineFile: false }, ctx));
			if (fallback.kind === "done") {
				setLocal({ ...fallback.value, names: [], machineFile: false, confirmed: false });
			} else if (fallback.kind === "failed") {
				setNotice(fallback.error);
			}
		} else if (r.kind === "failed") {
			setNotice(r.error);
		}
	}
	const [github, setGithub] = useState(false);
	const githubSecret = useRef<HTMLInputElement>(null);
	// Another tab may have enabled local mode. Do not combine it with a stale one-shot selection.
	useLayoutEffect(() => {
		if (localMode) {
			setLocal(undefined);
			setGithub(false);
		}
	}, [localMode]);
	const [sharing, setSharing] = useState(false);
	const [handoff, setHandoff] = useState(false);
	const [delegate, setDelegate] = useState(false);
	const [keepDelegate, setKeepDelegate] = useState(false);
	const [previewOpen, setPreviewOpen] = useState(false);
	const [previewDraft, setPreviewDraft] = useState("");
	const [previewUrl, setPreviewUrl] = useState<string>();
	const [previewSeq, setPreviewSeq] = useState(0);
	const [previewViewport, setPreviewViewport] = useState<"full" | "mobile">("full");
	const [btwOpen, setBtwOpen] = useState(false);
	const [checkpointsOpen, setCheckpointsOpen] = useState(false);
	const [checkpoints, setCheckpoints] = useState<readonly AcpCheckpoint[]>();
	const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
	const [jump, setJump] = useState(0);
	const [extras, setExtras] = useState(false);
	const changedFiles = useMemo(() => {
		const byPath = new Map<string, { path: string; edits: number; oldText?: string; newText: string }>();
		for (const item of session.transcript) {
			for (const tool of item.tools) {
				for (const diff of tool.diffs) {
					const prev = byPath.get(diff.path);
					byPath.set(diff.path, {
						path: diff.path,
						edits: (prev?.edits ?? 0) + 1,
						...(diff.oldText !== undefined ? { oldText: diff.oldText } : {}),
						newText: diff.newText,
					});
				}
			}
		}
		return [...byPath.values()];
	}, [session.transcript]);
	const operate = held.can.operate;
	const stop = held.can.stop;
	const promptAction = useAction(held);
	const controlAction = useAction(held);
	const checkpointAction = useAction(held);

	async function loadCheckpoints() {
		const reader = held.can.read;
		if (!reader) return;
		const res = await checkpointAction.run((ctx) => reader.listCheckpoints({ limit: 30 }, ctx));
		if (res.kind === "done") setCheckpoints(res.value);
	}

	const [interactionAnswer, setInteractionAnswer] = useState("");
	const [elicitValues, setElicitValues] = useState<Record<string, string | boolean | number>>({});

	const [presets] = usePreference(Presets);
	const offered = presets.filter(
		(p) => p.provider === acpKey(session.providerId) && session.models.some((m) => m.id === p.model),
	);
	const input = useRef<HTMLTextAreaElement>(null);
	const picker = useRef<HTMLInputElement>(null);
	const [files, setFiles] = useState<File[]>([]);
	const [notice, setNotice] = useState("");
	const [reading, setReading] = useState(false);
	const busy =
		localAction.pending ||
		controlAction.pending ||
		promptAction.pending ||
		["running", "waiting_permission", "waiting_elicitation"].includes(session.status);
	const follow = useFollowUps(draftKey, session, !offline, busy || reading, async (text) => {
		if (!operate) return;
		const result = await promptAction.run((ctx) => operate.prompt({ text }, ctx));
		return result.kind === "done" ? result.value : undefined;
	});
	const { draft: promptText, setDraft: setPromptText } = follow;
	const queueMode = session.status === "running" || !!session.pendingPermission || !!session.pendingElicitation;
	const canSend =
		(!local || local.confirmed) &&
		!handoff &&
		(queueMode
			? !local && !github && !delegate && !reading && !files.length && follow.canQueue
			: !offline && !busy && operate !== undefined && !!(promptText.trim() || files.length) && !reading);
	const [suggest, setSuggest] = useState<{ start: number; end: number; index: number } | null>(null);
	const Complete = useComponent(CompleteContext);
	const [context, setContext] = useState<{ query: string; items: readonly Completion[] }>({ query: "", items: [] });
	const receive = useCallback((query: string, items: readonly Completion[]) => setContext({ query, items }), []);
	const typed =
		suggest && promptText[suggest.start] === "@" && !busy && !reading
			? promptText.slice(suggest.start + 1, suggest.end).toLowerCase()
			: undefined;
	const matches =
		typed === undefined
			? []
			: [
					...(delegate ? presets : offered)
						.filter((p) => p.alias.startsWith(typed))
						.map((p) => ({
							key: p.alias,
							label: `@${p.alias} · ${p.model} ${p.acpLevel ?? ""}`,
							pick: () => (delegate ? insertReference(`@${p.alias}`, true) : void applyPreset(p.alias, true)),
						})),
					...(Complete && context.query === typed && typed.length >= 2
						? context.items.map((item) => ({
								key: item.key,
								label: item.icon ? (
									<>
										<item.icon /> {item.label} · {item.hint}
									</>
								) : (
									`${item.label} · ${item.hint}`
								),
								pick: () => insertReference(item.insert, true),
							}))
						: []),
				];
	// Restore the caret on commit, before the next keystroke can arrive.
	const referenceCaret = useRef<number | null>(null);
	useLayoutEffect(() => {
		const caret = referenceCaret.current;
		if (caret === null) return;
		referenceCaret.current = null;
		input.current?.focus();
		input.current?.setSelectionRange(caret, caret);
	});
	function insertReference(text: string, inline = false) {
		const field = input.current;
		if (!field || !operate) return;
		const start = inline && suggest ? suggest.start : field.selectionStart;
		const end = inline && suggest ? suggest.end : field.selectionEnd;
		const value = `${start && !/\s/.test(promptText[start - 1] ?? "") ? " " : ""}${text.trimEnd()} `;
		// Reuse a separator already in the draft rather than leaving the caret before it.
		const rest = end + (promptText[end] === " " ? 1 : 0);
		referenceCaret.current = start + value.length;
		setSuggest(null);
		setPromptText(promptText.slice(0, start) + value + promptText.slice(rest));
	}
	function matchCaret(el: HTMLTextAreaElement) {
		const end = el.selectionStart;
		const token = el.value.slice(0, end).match(/(?<!\S)@[\p{L}\p{N}.:_~-]*$/iu);
		setSuggest(
			token && end === el.selectionEnd && !/[\p{L}\p{N}.:_~-]/iu.test(el.value[end] ?? "")
				? { start: end - token[0].length, end, index: 0 }
				: null,
		);
	}
	async function applyPreset(alias: string, inline: boolean) {
		const preset = offered.find((p) => p.alias === alias);
		if (!operate || !preset || busy || reading) return;
		setSuggest(null);
		const result = await controlAction.run(async (ctx) => {
			const next =
				session.model === preset.model && session.acpSessionId
					? session
					: await operate.setModel({ model: preset.model }, ctx);
			const value = preset.acpLevel;
			if (value) {
				const option = next.configOptions.find((c) =>
					[c.id, c.category].some((k) => k === "thinking" || k === "thought_level"),
				);
				if (!option || !option.choices.some((c) => c.value === value))
					throw new Error(`Model selected, but ${value} thinking isn't available. Choose a level manually.`);
				await operate.setOption({ configId: option.id, value }, ctx);
			}
		});
		if (inline && suggest && result.kind === "done") {
			const { start, end } = suggest;
			setPromptText((current) =>
				current === promptText
					? current.slice(0, start) + current.slice(end + (current[end] === " " ? 1 : 0))
					: current,
			);
			requestAnimationFrame(() => {
				input.current?.focus();
				input.current?.setSelectionRange(start, start);
			});
		}
	}
	const quote = useCallback(
		(text: string) => {
			setPromptText((draft) => quoteDraft(draft, text));
			requestAnimationFrame(() => {
				const el = input.current;
				if (el) {
					el.focus();
					el.setSelectionRange(el.value.length, el.value.length);
					el.scrollTop = el.scrollHeight;
				}
			});
		},
		[setPromptText],
	);
	function addFiles(added: File[]) {
		try {
			const next = [...files, ...added];
			checkFiles(next);
			setFiles(next);
			setNotice("");
		} catch (error) {
			setNotice(String(error));
		}
		input.current?.focus();
	}
	async function pasteText() {
		try {
			const text = await navigator.clipboard.readText();
			const el = input.current;
			if (!el || el.readOnly || el.disabled) return;
			if (!text) {
				setNotice("No clipboard text. Paste images directly into the prompt or use Attach.");
				return;
			}
			const start = el.selectionStart;
			setPromptText(el.value.slice(0, start) + text + el.value.slice(el.selectionEnd));
			setNotice("");
			el.focus();
			requestAnimationFrame(() => el.setSelectionRange(start + text.length, start + text.length));
		} catch {
			setNotice("Browser blocked clipboard access. Use Ctrl+V, ⌘V or the system Paste menu.");
			input.current?.focus();
		}
	}
	async function handleSend() {
		if (!operate || !canSend) return;
		if (queueMode) {
			follow.enqueue();
			setSuggest(null);
			setExtras(false);
			return;
		}
		setReading(true);
		setNotice("");
		try {
			const githubToken = github ? githubSecret.current?.value.trim() : undefined;
			if (github && !/^github_pat_[a-zA-Z0-9_]{20,240}$/.test(githubToken ?? "")) {
				setNotice("Enter a dedicated token in GitHub settings or remove GitHub access.");
				return;
			}
			const payload = await preparePrompt(promptText, files);
			if (githubToken && payload.text.includes(githubToken)) {
				setNotice("Remove the GitHub token from the prompt or attachment before sending.");
				return;
			}
			if (!input.current) return;
			if (promptText.trim() !== "") pushHistory(promptText);
			setSuggest(null);
			setPromptText("");
			if (githubSecret.current) githubSecret.current.value = "";
			setGithub(false);
			setLocal(undefined);
			setFiles([]);
			setExtras(false);
			if (!keepDelegate) setDelegate(false);
			setJump((n) => n + 1);
			setReading(false);
			const result = await promptAction.run((ctx) =>
				operate.prompt(
					{
						...payload,
						...(localMode ? { threadLocal: localMode.id } : {}),
						...(local
							? { local: { receipt: local.receipt, names: local.names, machineFile: local.machineFile } }
							: {}),
						...(delegate ? { delegate: true } : {}),
						...(githubToken ? { githubToken } : {}),
					},
					ctx,
				),
			);
			if (result.kind !== "done") {
				follow.dispatch({ type: "hold", reason: "uncertain" });
				setNotice(
					result.kind === "failed" && result.error.includes("Not sent: ACP authentication required")
						? "Draft restored. Nothing was sent."
						: "Delivery not confirmed. Check the last turn before resending.",
				);
				setPromptText((now) => [promptText, now].filter(Boolean).join("\n"));
				setFiles((now) => [...files, ...now]);
			}
		} catch (error) {
			setNotice(String(error));
		} finally {
			setReading(false);
		}
	}

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: shield native editing shortcuts from the host window dispatcher, not an interactive container.
		<div
			className={styles.sessionShell}
			data-acp-session-screen=""
			data-extras={extras || undefined}
			onKeyDown={(event) => {
				if (
					(event.ctrlKey || event.metaKey) &&
					!event.altKey &&
					["c", "v", "x", "a"].includes(event.key.toLowerCase())
				)
					event.stopPropagation();
			}}
		>
			<div className={styles.sessionTopBar}>
				<SessionSheet
					session={session}
					{...(operate ? { operate } : {})}
					controlAction={controlAction}
					offered={offered}
					applyPreset={applyPreset}
					busy={busy}
					reading={reading}
					offline={offline}
				/>
				{session.folder ? (
					<span className={styles.sessionFolderHint} title={session.folder}>
						{session.folder}
					</span>
				) : null}
			</div>
			{operate && session.harness !== "custom" && (
				<Delegates operate={operate} offline={offline} running={queueMode} folder={session.folder} />
			)}
			{offline && <output>Pi connection interrupted. Reconnecting… Check the last turn before resending.</output>}
			{session.retryMessage ? (
				<div className={styles.tosBanner} data-acp-retrying="">
					<Text>{session.retryMessage}</Text>
				</div>
			) : null}

			{session.error ? (
				<div className={styles.card} data-acp-session-error="">
					<Text className={styles.badgeError}>{session.error}</Text>
				</div>
			) : null}

			{btwOpen ? (
				<AcpBtwDrawer onClose={() => setBtwOpen(false)} session={session} thing={thing} workspace={workspace} />
			) : null}

			{checkpointsOpen ? (
				<section className={styles.previewDrawer} data-acp-checkpoints="">
					<div className={styles.spaceBetween}>
						<div>
							<strong>Git Checkpoints</strong>{" "}
							<span className={styles.muted}>Side-effect-free tree snapshots of {session.folder}</span>
						</div>
						<div className={styles.row}>
							{operate ? (
								<button
									className={styles.action}
									disabled={checkpointAction.pending || busy}
									onClick={async () => {
										const res = await checkpointAction.run((ctx) => operate.createCheckpoint({}, ctx));
										if (res.kind === "done") {
											if (res.value === null) setNotice("Working folder is not a Git repository.");
											else await loadCheckpoints();
										}
									}}
									type="button"
								>
									Save checkpoint
								</button>
							) : null}
							<button
								className={styles.action}
								disabled={checkpointAction.pending}
								onClick={() => void loadCheckpoints()}
								type="button"
							>
								Refresh
							</button>
							<button className={styles.action} onClick={() => setCheckpointsOpen(false)} type="button">
								Close
							</button>
						</div>
					</div>
					<ErrorLine text={checkpointAction.error} />
					{checkpoints === undefined ? (
						<Text className={styles.muted}>Loading checkpoints…</Text>
					) : checkpoints.length === 0 ? (
						<Text className={styles.muted}>
							No Git checkpoints yet. Snapshots are saved automatically after tool turns in Git repos, or click
							Save checkpoint above.
						</Text>
					) : (
						<div className={styles.changedFilesList}>
							{checkpoints.map((cp) => (
								<div className={styles.checkpointRow} key={cp.id}>
									<div>
										<strong>{cp.label}</strong> <span className={styles.mono}>{cp.treeHash.slice(0, 8)}</span>{" "}
										<span className={styles.muted}>
											({cp.headRef} · {new Date(cp.at).toLocaleTimeString()})
										</span>
									</div>
									{operate ? (
										confirmRestoreId === cp.id ? (
											<div className={styles.row}>
												<button
													className={styles.action}
													disabled={checkpointAction.pending || busy}
													onClick={async () => {
														const res = await checkpointAction.run((ctx) =>
															operate.restoreCheckpoint({ id: cp.id }, ctx),
														);
														setConfirmRestoreId(null);
														if (res.kind === "done") {
															setNotice(`Restored working tree to ${cp.treeHash.slice(0, 8)}.`);
														}
													}}
													type="button"
												>
													Confirm rewind
												</button>
												<button
													className={styles.action}
													onClick={() => setConfirmRestoreId(null)}
													type="button"
												>
													Cancel
												</button>
											</div>
										) : (
											<button
												className={styles.action}
												disabled={checkpointAction.pending || busy}
												onClick={() => setConfirmRestoreId(cp.id)}
												type="button"
											>
												Restore
											</button>
										)
									) : null}
								</div>
							))}
						</div>
					)}
				</section>
			) : null}

			{previewOpen ? (
				<section className={styles.previewDrawer} data-acp-preview="">
					<form
						className={styles.row}
						onSubmit={(e) => {
							e.preventDefault();
							const next = normalizePreviewUrl(previewDraft);
							if (next) {
								setPreviewDraft(next);
								setPreviewUrl(next);
								setPreviewSeq((n) => n + 1);
							}
						}}
					>
						<input
							aria-label="ACP Preview URL"
							className={styles.input}
							onChange={(e) => setPreviewDraft(e.target.value)}
							placeholder="https://… or localhost:3000"
							style={{ flex: 1, minWidth: 160 }}
							type="text"
							value={previewDraft}
						/>
						<button
							className={styles.action}
							onClick={() => setPreviewViewport((v) => (v === "full" ? "mobile" : "full"))}
							type="button"
						>
							{previewViewport === "full" ? "390px" : "Full"}
						</button>
						<button
							className={styles.action}
							disabled={!previewUrl}
							onClick={() => setPreviewSeq((n) => n + 1)}
							type="button"
						>
							Reload
						</button>
						<button
							className={styles.action}
							disabled={!previewUrl}
							onClick={() => previewUrl && window.open(previewUrl, "_blank", "noopener,noreferrer")}
							type="button"
						>
							Open
						</button>
						<button className={styles.action} onClick={() => setPreviewOpen(false)} type="button">
							Close
						</button>
					</form>
					{previewUrl ? (
						<div className={styles.previewStage}>
							<iframe
								className={styles.previewFrame}
								key={`${previewUrl}:${previewSeq}`}
								referrerPolicy="no-referrer"
								sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
								src={previewUrl}
								style={previewViewport === "mobile" ? { width: 390 } : undefined}
								title="ACP live preview"
							/>
						</div>
					) : (
						<Text className={styles.muted}>
							Zero-Chromium sandboxed iframe preview. Enter a URL above to inspect a dev server alongside this
							ACP session.
						</Text>
					)}
				</section>
			) : null}

			{/* Live Streaming Transcript */}
			<SessionTranscript
				positionKey={draftKey}
				jump={jump}
				items={session.transcript}
				quote={operate ? quote : undefined}
			/>

			{/* Live Permission Bar (never auto-approved) */}
			{session.pendingPermission && operate !== undefined ? (
				<PermissionBar
					answer={interactionAnswer}
					onAnswerChange={setInteractionAnswer}
					onRespond={(outcome, optionId, freeText) => {
						const reqId = session.pendingPermission!.requestId;
						setInteractionAnswer("");
						void controlAction.run((ctx) =>
							operate.respondPermission(
								{
									requestId: reqId,
									outcome,
									...(optionId ? { optionId } : {}),
									...(freeText ? { answer: freeText } : {}),
								},
								ctx,
							),
						);
					}}
					pending={controlAction.pending}
					permission={session.pendingPermission}
				/>
			) : null}

			{/* Live Elicitation Bar (qN + qN_other support) */}
			{session.pendingElicitation && operate !== undefined ? (
				<ElicitationBar
					elicitation={session.pendingElicitation}
					onRespond={(elicitAction, content) => {
						const reqId = session.pendingElicitation!.requestId;
						setElicitValues({});
						void controlAction.run((ctx) =>
							operate.respondElicitation(
								{
									requestId: reqId,
									action: elicitAction,
									...(content ? { content } : {}),
								},
								ctx,
							),
						);
					}}
					onValueChange={(name, val) => setElicitValues((prev) => ({ ...prev, [name]: val }))}
					pending={controlAction.pending}
					values={elicitValues}
				/>
			) : null}

			{operate &&
				!github &&
				!handoff &&
				!delegate &&
				session.harness !== "custom" &&
				/(?:^|\s)@roam(?=\s|$)/i.test(promptText) && (
					<output data-acp-delegate-hint="">
						@roam is text only. Use + → Send to Pi directly, or enable delegation and approve each action.{" "}
						<button
							type="button"
							className={styles.action}
							disabled={busy || offline}
							onClick={() => setDelegate(true)}
						>
							Enable delegation
						</button>
					</output>
				)}
			{localMode && operate && (
				<section className={styles.localActiveBar} data-acp-thread-local="">
					<span className={styles.localActiveMeta}>
						<i aria-hidden="true" className={styles.localActiveDot} />
						<strong>Local tools</strong>
						<span className={styles.muted}>
							Owner sends only
							{localMode.names.length ? ` · MCP: ${localMode.names.join(", ")}` : ""}
						</span>
					</span>
					<button
						className={styles.localTurnOff}
						type="button"
						disabled={localAction.pending || offline}
						onClick={async () => {
							const r = await localAction.run((ctx) => operate.disableLocal({ id: localMode.id }, ctx));
							if (r.kind === "failed") setNotice(r.error);
						}}
					>
						{busy ? "Turn off & stop" : "Turn off"}
					</button>
				</section>
			)}
			{local && !localMode && operate && (
				<section className={styles.approvalBar} data-acp-local="">
					<strong>Local tools · choose how long</strong>
					<span>
						{local.binary} in {session.folder}
					</span>
					<span>
						Trust this provider, project and thread history as your host account. Tools can read or copy files and
						credentials, act as you, or leave processes behind. Output stays in thread history. Sandbox approvals
						still apply.
					</span>
					<span>
						With Delegate on, use roam threads send for a reviewed local follow-up. No Roam key is supplied.
					</span>
					<label>
						<input
							type="checkbox"
							checked={local.machineFile}
							disabled={busy || reading}
							onChange={(e) => void reviewLocal([], e.target.checked)}
						/>
						Include eligible machine mcp.json commands (independent of native worker settings)
					</label>
					{local.available.map((name) => (
						<label key={name}>
							<input
								type="checkbox"
								disabled={busy || reading || (!local.names.includes(name) && local.names.length >= 8)}
								checked={local.names.includes(name)}
								onChange={(e) =>
									void reviewLocal(
										e.target.checked ? [...local.names, name] : local.names.filter((n) => n !== name),
										local.machineFile,
									)
								}
							/>
							{name === "executor" ? "Executor MCP · signed-in host account, no extra Pi per-call review" : name}
						</label>
					))}
					{local.servers.map((s) => (
						<code key={s.name}>
							{s.name}: {s.command} {s.args.join(" ")}
						</code>
					))}
					<label>
						<input
							type="checkbox"
							disabled={reading || busy}
							checked={local.confirmed}
							onChange={(e) => setLocal({ ...local, confirmed: e.target.checked })}
						/>
						Allow host account access for the next send, or keep it on below
					</label>
					<button type="button" className={styles.action} disabled={reading} onClick={() => setLocal(undefined)}>
						Use isolated mode
					</button>
					<button
						type="button"
						data-acp-keep-local=""
						className={styles.action}
						disabled={!local.confirmed || reading || busy || offline}
						onClick={async () => {
							const r = await localAction.run((ctx) =>
								operate.keepLocal(
									{ receipt: local.receipt, names: local.names, machineFile: local.machineFile },
									ctx,
								),
							);
							if (r.kind === "done") setLocal(undefined);
							else if (r.kind === "failed") setNotice(r.error);
						}}
					>
						Keep on for this thread
					</button>
					<span>
						Applies to your manual sends until turned off, sharing changes, or the service reloads. Turning off
						stops active local work.
					</span>
				</section>
			)}
			{github && operate && (
				<section className={styles.approvalBar} data-acp-github="">
					<strong>GitHub · next send only</strong>
					<span>
						Use a short-lived, fine-grained token limited to the needed repositories. The provider, its tools and
						subprocesses can read and copy it. Only use a trusted harness and project. Ending the turn does not
						revoke the token at GitHub.
					</span>
					<input
						aria-label="Fine-grained GitHub token"
						autoComplete="off"
						type="password"
						ref={githubSecret}
						maxLength={255}
						disabled={reading || busy}
					/>
					<button type="button" className={styles.action} disabled={reading} onClick={() => setGithub(false)}>
						Remove GitHub access
					</button>
				</section>
			)}
			{sharing && <ManageDialog workspace={workspace} thing={thing} onClose={() => setSharing(false)} />}
			{handoff && operate && (
				<Handoff
					operate={operate}
					draft={promptText}
					folder={session.folder}
					rows={session.transcript}
					offline={offline}
					close={() => setHandoff(false)}
				/>
			)}
			{delegate && (
				<output data-acp-delegate-armed="">
					Delegation {keepDelegate ? "on for consecutive sends" : "for next send"} · Each action needs your
					approval.{" "}
					<label className={styles.inlineCheck}>
						<input
							type="checkbox"
							data-acp-keep-delegate=""
							checked={keepDelegate}
							onChange={(e) => setKeepDelegate(e.target.checked)}
						/>{" "}
						Keep armed
					</label>{" "}
					<button
						className={styles.action}
						type="button"
						onClick={() => {
							setDelegate(false);
							setKeepDelegate(false);
						}}
					>
						Remove
					</button>
				</output>
			)}
			{changedFiles.length > 0 && (
				<details className={styles.changedFiles} data-acp-changed-files="">
					<summary>
						<span>Changed files ({changedFiles.length})</span>
						<span className={styles.muted}>
							{changedFiles
								.slice(0, 3)
								.map((f) => f.path.split("/").pop() || f.path)
								.join(", ")}
							{changedFiles.length > 3 ? ` +${changedFiles.length - 3}` : ""}
						</span>
					</summary>
					<div className={styles.changedFilesList}>
						{changedFiles.map((file) => (
							<details className={styles.changedFileItem} key={file.path}>
								<summary>
									<span className={styles.mono}>{file.path}</span>
									{file.edits > 1 ? <span className={styles.muted}>{file.edits} edits</span> : null}
								</summary>
								<pre className={styles.diffBlock}>
									{file.oldText !== undefined
										? `${file.oldText
												.split("\n")
												.map((l) => `- ${l}`)
												.join("\n")}\n`
										: ""}
									{file.newText
										.split("\n")
										.map((l) => `+ ${l}`)
										.join("\n")}
								</pre>
							</details>
						))}
					</div>
				</details>
			)}
			{follow.panel}
			{/* Prompt Composer + Stop/Cancel */}
			<div
				className={styles.composerBox}
				data-acp-composer=""
				data-acp-empty={
					operate &&
					!busy &&
					!delegate &&
					!follow.count &&
					!extras &&
					!files.length &&
					!promptText &&
					!reading &&
					!notice &&
					!controlAction.error &&
					!promptAction.error
						? ""
						: undefined
				}
			>
				{operate && (
					<button
						type="button"
						className={styles.mobileToggle}
						aria-label="Composer tools"
						aria-expanded={extras}
						onClick={() => setExtras(!extras)}
					>
						{extras ? "−" : "+"}
					</button>
				)}
				{operate && (
					<>
						<input
							hidden
							ref={picker}
							type="file"
							multiple
							aria-label="Attach files"
							onChange={(event) => {
								addFiles(Array.from(event.currentTarget.files ?? []));
								event.currentTarget.value = "";
							}}
						/>
						{files.length > 0 && (
							<div className={styles.row}>
								{files.map((file) => (
									<button
										key={`${files.indexOf(file)}-${file.name}`}
										className={styles.fileChip}
										type="button"
										title="Remove attachment"
										disabled={reading}
										onClick={() => {
											setFiles(files.filter((f) => f !== file));
											setNotice("");
										}}
									>
										{file.name} ×
									</button>
								))}
							</div>
						)}
						{notice && <output>{notice}</output>}
					</>
				)}
				{Complete && typed !== undefined && typed.length >= 2 && (
					<Complete surface="acp" workspace={workspace} query={typed} receive={receive} />
				)}
				{suggest && matches.length > 0 && (
					<div className={styles.aliasList} data-acp-inline-presets="">
						{matches.map((p, i) => (
							<button
								type="button"
								key={p.key}
								aria-pressed={i === suggest.index}
								disabled={busy || reading}
								onMouseDown={(e) => e.preventDefault()}
								onClick={p.pick}
							>
								{p.label}
							</button>
						))}
					</div>
				)}
				<textarea
					ref={input}
					data-acp-suggesting={matches.length ? "" : undefined}
					onSelect={(e) => matchCaret(e.currentTarget)}
					readOnly={reading}
					onPaste={(event) => {
						event.stopPropagation();
						if (!operate || reading || !event.clipboardData.files.length) return;
						event.preventDefault();
						addFiles(Array.from(event.clipboardData.files));
					}}
					onDragOver={(event) => {
						if (operate && event.dataTransfer.types.includes("Files")) event.preventDefault();
					}}
					onDrop={(event) => {
						if (!operate || !event.dataTransfer.files.length) return;
						event.preventDefault();
						event.stopPropagation();
						if (!reading) addFiles(Array.from(event.dataTransfer.files));
					}}
					aria-label="Prompt"
					className={styles.textarea}
					data-acp-prompt-input=""
					disabled={operate === undefined}
					onChange={(e) => {
						setPromptText(e.target.value);
						matchCaret(e.currentTarget);
					}}
					onKeyDown={(e) => {
						if (e.nativeEvent.isComposing) return;
						if (suggest && matches.length && !e.shiftKey && !e.metaKey && !e.altKey && !e.ctrlKey) {
							if (e.key === "Escape") {
								e.preventDefault();
								e.stopPropagation();
								setSuggest(null);
								return;
							}
							if (e.key === "ArrowDown" || e.key === "ArrowUp") {
								e.preventDefault();
								const index =
									(suggest.index + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
								setSuggest({ ...suggest, index });
								const list = input.current?.previousElementSibling;
								if (list?.hasAttribute("data-acp-inline-presets"))
									list.children[index]?.scrollIntoView({ block: "nearest" });
								return;
							}
							if (e.key === "Enter" || e.key === "Tab") {
								e.preventDefault();
								const choice = matches[suggest.index];
								choice?.pick();
								return;
							}
						}
						if (e.key !== "Enter") return;
						if (e.shiftKey) return;
						if (e.ctrlKey || e.metaKey || e.altKey) {
							e.preventDefault();
							const el = e.currentTarget;
							const start = el.selectionStart ?? promptText.length;
							const end = el.selectionEnd ?? promptText.length;
							const next = `${promptText.slice(0, start)}\n${promptText.slice(end)}`;
							setPromptText(next);
							requestAnimationFrame(() => {
								el.selectionStart = start + 1;
								el.selectionEnd = start + 1;
							});
							return;
						}
						e.preventDefault();
						if (canSend) handleSend();
					}}
					placeholder={queueMode ? "Queue a follow-up…" : "Ask the ACP agent…"}
					title="Enter to send, Shift+Enter or Ctrl+Enter for new line"
					rows={3}
					value={promptText}
				/>
				<div className={styles.spaceBetween} data-acp-actions="">
					{operate && (
						<div className={styles.row} data-acp-extras="">
							{session.harness !== "custom" && (
								<button
									type="button"
									data-acp-delegate=""
									className={styles.action}
									disabled={github || busy || offline || handoff || reading}
									aria-pressed={delegate}
									onClick={() => {
										const next = !delegate;
										setDelegate(next);
										if (!next) setKeepDelegate(false);
										setExtras(false);
									}}
								>
									Delegate
								</button>
							)}
							{session.harness !== "custom" && (
								<button
									type="button"
									data-acp-local-open=""
									className={styles.action}
									disabled={!!localMode || !!local || reading || busy || offline || github || handoff}
									onClick={() => {
										setExtras(false);
										void reviewLocal();
									}}
								>
									Local tools
								</button>
							)}
							{session.harness !== "custom" && (
								<button
									type="button"
									data-acp-github-open=""
									className={styles.action}
									disabled={!!localMode || !!local || reading || busy || offline || delegate || handoff}
									aria-pressed={github}
									onClick={() => {
										setGithub(!github);
										setExtras(false);
									}}
								>
									GitHub
								</button>
							)}
							<button
								type="button"
								className={styles.action}
								data-acp-open-handoff=""
								disabled={!!local || github || reading || delegate}
								onClick={() => {
									setHandoff(true);
									setExtras(false);
								}}
							>
								Send to Pi
							</button>
							<button
								type="button"
								className={styles.action}
								data-acp-preview-toggle=""
								aria-pressed={previewOpen}
								onClick={() => {
									setPreviewOpen((v) => !v);
									setExtras(false);
								}}
							>
								Preview
							</button>
							<button
								type="button"
								className={styles.action}
								data-acp-btw-toggle=""
								aria-pressed={btwOpen}
								onClick={() => {
									setBtwOpen((v) => !v);
									setExtras(false);
								}}
							>
								BTW
							</button>
							<button
								type="button"
								className={styles.action}
								data-acp-checkpoints-toggle=""
								aria-pressed={checkpointsOpen}
								onClick={() => {
									const next = !checkpointsOpen;
									setCheckpointsOpen(next);
									setExtras(false);
									if (next) void loadCheckpoints();
								}}
							>
								Checkpoints
							</button>
							<button
								type="button"
								className={styles.action}
								data-acp-share=""
								title="Share thread (Viewer can stop)"
								onClick={() => {
									setSharing(true);
									setExtras(false);
								}}
							>
								Share
							</button>
							{!reading && <BrowseContext workspace={workspace} surface="acp" insert={insertReference} />}
							<button type="button" className={styles.action} disabled={reading || github} onClick={pasteText}>
								Paste
							</button>
							<button
								type="button"
								className={styles.action}
								disabled={reading}
								title="UTF-8 text, PNG, JPEG or WebP · 4 files, 1.5 MiB total"
								onClick={() => picker.current?.click()}
							>
								+ Attach
							</button>
						</div>
					)}
					<ErrorLine text={controlAction.error ?? promptAction.error} />
					<div className={styles.sendGroup}>
						{stop !== undefined &&
						(session.status === "running" ||
							session.status === "waiting_permission" ||
							session.status === "waiting_elicitation") ? (
							<Button
								data-acp-cancel=""
								onClick={() => {
									if (follow.count) follow.dispatch({ type: "hold", reason: "stopped" });
									return controlAction.run((ctx) => stop.cancel({}, ctx));
								}}
								pending={controlAction.pending}
							>
								Stop
							</Button>
						) : null}
						{operate !== undefined ? (
							<Button
								data-acp-send=""
								disabled={!canSend}
								onClick={handleSend}
								pending={!queueMode && promptAction.pending}
							>
								{queueMode ? "Queue" : "Send"}
							</Button>
						) : null}
					</div>
				</div>
			</div>
			<ComposerHistoryBridge />
		</div>
	);
}

const TIME_TODAY = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const TIME_OTHER_DAY = new Intl.DateTimeFormat(undefined, {
	month: "short",
	day: "numeric",
	hour: "numeric",
	minute: "2-digit",
});

function formatTurnTime(ms: number): { readonly label: string; readonly iso: string } | undefined {
	if (!Number.isFinite(ms) || ms <= 0) return undefined;
	const date = new Date(ms);
	const now = new Date();
	const sameDay =
		date.getFullYear() === now.getFullYear() &&
		date.getMonth() === now.getMonth() &&
		date.getDate() === now.getDate();
	return {
		label: sameDay ? TIME_TODAY.format(date) : TIME_OTHER_DAY.format(date),
		iso: date.toISOString(),
	};
}

function formatTurnTiming(item: AcpTranscriptItem): string | undefined {
	const parts: string[] = [];
	if (item.ttftMs !== undefined && item.ttftMs >= 0) {
		parts.push(item.ttftMs < 1000 ? `${Math.round(item.ttftMs)}ms TTFT` : `${(item.ttftMs / 1000).toFixed(1)}s TTFT`);
	}
	if (item.tokensPerSecond !== undefined && item.tokensPerSecond > 0) {
		parts.push(
			`${item.tokensPerSecond < 10 ? item.tokensPerSecond.toFixed(1) : Math.round(item.tokensPerSecond)} tok/s`,
		);
	}
	return parts.length > 0 ? parts.join(" · ") : undefined;
}

function Actions({ text, quote }: { text: string; quote: ((text: string) => void) | undefined }) {
	const [label, setLabel] = useState("Copy");
	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
			setLabel("Copied");
		} catch {
			setLabel("Copy blocked — select text");
		}
		setTimeout(() => setLabel("Copy"), 2400);
	}
	return (
		<>
			<button type="button" className={styles.action} onClick={copy}>
				{label}
			</button>
			{quote && (
				<button type="button" className={styles.action} onClick={() => quote(text)}>
					Quote
				</button>
			)}
		</>
	);
}
const positions = new Map<string, number>();
// Draft typing and permission inputs leave the transcript and formatted tool diffs alone.
const SessionTranscript = memo(function SessionTranscript({
	positionKey,
	jump,
	items,
	quote,
}: {
	readonly positionKey: string;
	readonly jump: number;
	readonly items: readonly AcpTranscriptItem[];
	quote: ((text: string) => void) | undefined;
}) {
	const scroller = useRef<HTMLDivElement>(null);
	const following = useRef(true);
	const last = items.at(-1);
	useLayoutEffect(() => {
		const el = scroller.current;
		if (!el) return;
		const prior = positions.get(positionKey);
		if (prior !== undefined) {
			el.scrollTop = prior;
			following.current = false;
		}
	}, [positionKey]);
	useLayoutEffect(() => {
		if (jump && scroller.current) {
			following.current = true;
			scroller.current.scrollTop = scroller.current.scrollHeight;
		}
	}, [jump]);
	// Follow streaming output only while the reader is already at the end.
	useLayoutEffect(() => {
		const el = scroller.current;
		if (el && last && following.current) el.scrollTop = el.scrollHeight;
	}, [last]);
	return (
		<div
			ref={scroller}
			className={styles.transcript}
			data-acp-transcript=""
			onScroll={({ currentTarget: el }) => {
				following.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 16;
				if (!positionKey) return;
				positions.delete(positionKey);
				if (!following.current) {
					positions.set(positionKey, el.scrollTop);
					if (positions.size > 50) {
						const oldest = positions.keys().next().value;
						if (oldest) positions.delete(oldest);
					}
				}
			}}
		>
			{items.length === 0 ? (
				<Text className={styles.muted}>Send a prompt to start working with this ACP agent.</Text>
			) : (
				items.map((item) => {
					if (item.role === "user") {
						const sentTime = formatTurnTime(item.createdAt);
						return (
							<div className={styles.turnUser} data-acp-turn="user" key={item.id}>
								<div>{item.text}</div>
								<div className={styles.turnFoot} data-acp-turn-foot="">
									<Actions text={item.text} quote={quote} />
									{sentTime ? (
										<time dateTime={sentTime.iso} title={sentTime.iso}>
											{sentTime.label}
										</time>
									) : null}
								</div>
							</div>
						);
					}
					const doneTime =
						item.status === "streaming" ? undefined : formatTurnTime(item.updatedAt || item.createdAt);
					const timing = formatTurnTiming(item);
					return (
						<div className={styles.turnAssistant} data-acp-turn="assistant" key={item.id}>
							<Activity item={item} />
							{item.text ? (
								<div data-acp-assistant-text="">
									<Markdown
										components={imageLinks}
										text={item.text}
										writing={item.status === "streaming"}
										breaks
									/>
								</div>
							) : item.status === "streaming" ? (
								<Text className={styles.muted}>Streaming response...</Text>
							) : null}

							{item.error ? <Text className={styles.badgeError}>{item.error}</Text> : null}

							{doneTime || timing || (item.status !== "streaming" && item.text) ? (
								<div className={styles.turnFoot} data-acp-turn-foot="">
									{item.status !== "streaming" && item.text && <Actions text={item.text} quote={quote} />}
									{doneTime ? (
										<time dateTime={doneTime.iso} title={doneTime.iso}>
											{doneTime.label}
										</time>
									) : null}
									{doneTime && timing ? <span aria-hidden="true">·</span> : null}
									{timing ? <span data-acp-turn-timing="">{timing}</span> : null}
								</div>
							) : null}
						</div>
					);
				})
			)}
		</div>
	);
});

function PermissionBar({
	permission,
	answer,
	onAnswerChange,
	onRespond,
	pending,
}: {
	readonly permission: AcpPendingPermission;
	readonly answer: string;
	readonly onAnswerChange: (val: string) => void;
	readonly onRespond: (outcome: "selected" | "cancelled", optionId?: string, answer?: string) => void;
	readonly pending: boolean;
}) {
	return (
		<div className={styles.approvalBar} data-acp-permission-bar="">
			<Text>
				<strong>{permission.isInteraction ? "Agent Question" : "Permission Required"}:</strong> {permission.title}
			</Text>
			{permission.description ? <pre className={styles.diffBlock}>{permission.description}</pre> : null}
			{permission.isInteraction ? (
				<input
					aria-label="Custom answer"
					className={styles.input}
					data-acp-permission-answer=""
					onChange={(e) => onAnswerChange(e.target.value)}
					placeholder="Optional custom answer"
					type="text"
					value={answer}
				/>
			) : null}
			<div className={styles.row}>
				{permission.options.map((opt) => (
					<Button
						data-acp-permission-option={opt.optionId}
						key={opt.optionId}
						onClick={() => onRespond("selected", opt.optionId, answer.trim() || undefined)}
						pending={pending}
					>
						{opt.name}
					</Button>
				))}
				<Button data-acp-permission-cancel="" onClick={() => onRespond("cancelled")} pending={pending}>
					Deny / Cancel
				</Button>
			</div>
		</div>
	);
}

function ElicitationBar({
	elicitation,
	values,
	onValueChange,
	onRespond,
	pending,
}: {
	readonly elicitation: AcpPendingElicitation;
	readonly values: Record<string, string | boolean | number>;
	readonly onValueChange: (name: string, val: string | boolean | number) => void;
	readonly onRespond: (
		action: "accept" | "decline" | "cancel",
		content?: Record<string, string | boolean | number>,
	) => void;
	readonly pending: boolean;
}) {
	return (
		<div className={styles.approvalBar} data-acp-elicitation-bar="">
			<Text>
				<strong>Input Requested:</strong> {elicitation.message}
			</Text>
			{elicitation.fields.map((field) => {
				const fieldId = `acp-elicit-${elicitation.requestId}-${field.name}`;
				return (
					<div key={field.name}>
						<label className={styles.fieldLabel} htmlFor={fieldId}>
							{field.label}
						</label>
						{field.type === "enum" ? (
							<select
								className={styles.select}
								data-acp-elicit-field={field.name}
								id={fieldId}
								onChange={(e) => onValueChange(field.name, e.target.value)}
								value={String(values[field.name] ?? field.options[0] ?? "")}
							>
								{field.options.map((opt) => (
									<option key={opt} value={opt}>
										{opt}
									</option>
								))}
							</select>
						) : field.type === "boolean" ? (
							<input
								checked={Boolean(values[field.name])}
								data-acp-elicit-field={field.name}
								id={fieldId}
								onChange={(e) => onValueChange(field.name, e.target.checked)}
								type="checkbox"
							/>
						) : (
							<input
								className={styles.input}
								data-acp-elicit-field={field.name}
								id={fieldId}
								onChange={(e) =>
									onValueChange(field.name, field.type === "number" ? Number(e.target.value) : e.target.value)
								}
								type={field.type === "number" ? "number" : "text"}
								value={String(values[field.name] ?? "")}
							/>
						)}
						{field.allowOther ? (
							<input
								aria-label={`${field.label} (other)`}
								className={styles.input}
								data-acp-elicit-field={`${field.name}_other`}
								onChange={(e) => onValueChange(`${field.name}_other`, e.target.value)}
								placeholder="Other (specify)..."
								style={{ marginTop: 4 }}
								type="text"
								value={String(values[`${field.name}_other`] ?? "")}
							/>
						) : null}
					</div>
				);
			})}
			<div className={styles.row}>
				<Button
					data-acp-elicit-submit=""
					onClick={() => {
						const content: Record<string, string | boolean | number> = { ...values };
						for (const field of elicitation.fields) {
							if (field.type === "enum" && content[field.name] === undefined && field.options[0]) {
								content[field.name] = field.options[0];
							}
						}
						onRespond("accept", content);
					}}
					pending={pending}
				>
					Submit
				</Button>
				<Button data-acp-elicit-decline="" onClick={() => onRespond("decline")} pending={pending}>
					Decline
				</Button>
			</div>
		</div>
	);
}
