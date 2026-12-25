// Web UI for `AcpSessionKind`: creation form, live streaming transcript (text + collapsible thinking +
// tool/diff cards), live permission & elicitation bars, model/thought_level/mode pickers, Stop/Cancel,
// and usage/speed footer.

import { imageLinks, Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, Stack, Text } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	type MakeProps,
	PageConnection,
	type ThingViewProps,
	useAction,
	useComponent,
	useMakeState,
	useRegistry,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { memo, useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { acpKey, Presets } from "../composer/presets.ts";
import { BrowseContext, CompleteContext, type Completion } from "../context-hub/contract.web.ts";
import { checkFiles, preparePrompt, quoteDraft } from "./attachments.ts";
import {
	type AcpPendingElicitation,
	type AcpPendingPermission,
	type AcpProviderId,
	AcpProviderKind,
	type AcpSessionInput,
	type AcpSessionKind,
	type AcpToolCallItem,
	type AcpTranscriptItem,
} from "./contract.ts";
import styles from "./web.module.css";

export const SESSION_READ = ["session"] as const;

const EMPTY_PROVIDER_ROWS: readonly { readonly thing: string; readonly name: string }[] = [];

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
				<input
					className={styles.input}
					data-acp-session-folder=""
					disabled={blocked}
					id={folderInputId}
					onChange={(e) => setFolder(e.target.value)}
					placeholder="/path/to/project"
					type="text"
					value={folder}
				/>
			</label>
		</Stack>
	);
}

/** Main interactive ACP session view. */
export function AcpSessionScreen(props: ThingViewProps<typeof AcpSessionKind, typeof SESSION_READ>) {
	return <Session key={props.thing} {...props} />;
}
function Session({ held, workspace }: ThingViewProps<typeof AcpSessionKind, typeof SESSION_READ>) {
	const { session } = held.data;
	const connection = useRegistry(PageConnection);
	const offline = connection !== undefined && connection !== "connected";
	const [controls, setControls] = useState(false);
	const [extras, setExtras] = useState(false);
	const operate = held.can.operate;
	const stop = held.can.stop;
	const promptAction = useAction(held);
	const controlAction = useAction(held);

	const [promptText, setPromptText] = useState("");
	const [interactionAnswer, setInteractionAnswer] = useState("");
	const [elicitValues, setElicitValues] = useState<Record<string, string | boolean | number>>({});

	const [presets] = usePreference(Presets);
	const offered = presets.filter(
		(p) => p.provider === acpKey(session.providerId) && session.models.some((m) => m.id === p.model),
	);
	const thoughtOption = session.configOptions.find(
		(c) =>
			c.category === "thought_level" || c.category === "thinking" || c.id === "thought_level" || c.id === "thinking",
	);

	const statusClass =
		session.status === "running"
			? `${styles.badge} ${styles.badgeWarn}`
			: session.status === "waiting_permission" || session.status === "waiting_elicitation"
				? `${styles.badge} ${styles.badgeWarn}`
				: session.status === "error"
					? `${styles.badge} ${styles.badgeError}`
					: `${styles.badge} ${styles.badgeOk}`;

	const input = useRef<HTMLTextAreaElement>(null);
	const picker = useRef<HTMLInputElement>(null);
	const [files, setFiles] = useState<File[]>([]);
	const [notice, setNotice] = useState("");
	const [reading, setReading] = useState(false);
	const busy =
		controlAction.pending ||
		promptAction.pending ||
		["running", "waiting_permission", "waiting_elicitation"].includes(session.status);
	const canSend = !offline && !busy && operate !== undefined && !!(promptText.trim() || files.length) && !reading;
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
					...offered
						.filter((p) => p.alias.startsWith(typed))
						.map((p) => ({
							key: p.alias,
							label: `@${p.alias} · ${p.model} ${p.acpLevel ?? ""}`,
							pick: () => void applyPreset(p.alias, true),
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
	const quote = useCallback((text: string) => {
		setPromptText((draft) => quoteDraft(draft, text));
		requestAnimationFrame(() => {
			const el = input.current;
			if (el) {
				el.focus();
				el.setSelectionRange(el.value.length, el.value.length);
				el.scrollTop = el.scrollHeight;
			}
		});
	}, []);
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
		setReading(true);
		setNotice("");
		try {
			const payload = await preparePrompt(promptText, files);
			if (!input.current) return;
			setSuggest(null);
			setPromptText("");
			setFiles([]);
			setReading(false);
			const result = await promptAction.run((ctx) => operate.prompt(payload, ctx));
			if (result.kind !== "done") {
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
			data-controls={controls || undefined}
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
			{/* Header bar with status, folder, and model/thought_level/mode controls */}
			<div className={`${styles.spaceBetween} ${styles.header}`}>
				<button
					type="button"
					className={styles.mobileToggle}
					aria-expanded={controls}
					onClick={() => setControls(!controls)}
				>
					{controls ? "Close settings" : "Settings"}
				</button>
				<div className={styles.row}>
					<span className={statusClass} data-acp-session-status={session.status}>
						{session.status}
					</span>
					<span className={styles.badge}>{session.harness}</span>
					<span className={styles.muted} data-acp-session-folder-label="">
						{session.folder}
					</span>
				</div>

				<div className={styles.row}>
					{operate && offered.length > 0 && (
						<select
							aria-label="ACP presets"
							className={styles.selectCompact}
							value=""
							disabled={busy || reading}
							onChange={(e) => void applyPreset(e.currentTarget.value, false)}
						>
							<option value="" disabled>
								@ Presets
							</option>
							{offered.map((p) => (
								<option key={p.alias} value={p.alias}>
									@{p.alias} · {p.model}
									{p.acpLevel ? ` · ${p.acpLevel}` : ""}
								</option>
							))}
						</select>
					)}
					{operate !== undefined && session.models.length > 0 ? (
						<select
							aria-label="Model"
							className={styles.selectCompact}
							data-acp-model-picker=""
							onChange={(e) => void controlAction.run((ctx) => operate.setModel({ model: e.target.value }, ctx))}
							value={session.model}
						>
							{session.models.map((m) => (
								<option key={m.id} value={m.id}>
									{m.name}
								</option>
							))}
						</select>
					) : session.model ? (
						<span className={styles.badge} data-acp-model-badge="">
							{session.model}
						</span>
					) : null}

					{operate !== undefined && thoughtOption && thoughtOption.choices.length > 0 ? (
						<select
							aria-label="Thought level"
							className={styles.selectCompact}
							data-acp-thought-picker=""
							onChange={(e) =>
								void controlAction.run((ctx) =>
									operate.setOption({ configId: thoughtOption.id, value: e.target.value }, ctx),
								)
							}
							value={session.thoughtLevel || thoughtOption.current}
						>
							{thoughtOption.choices.map((c) => (
								<option key={c.value} value={c.value}>
									Thought: {c.name}
								</option>
							))}
						</select>
					) : null}

					{operate !== undefined && session.modes.length > 0 ? (
						<select
							aria-label="Mode"
							className={styles.selectCompact}
							data-acp-mode-picker=""
							onChange={(e) => void controlAction.run((ctx) => operate.setMode({ mode: e.target.value }, ctx))}
							value={session.mode}
						>
							{session.modes.map((m) => (
								<option key={m.id} value={m.id}>
									Mode: {m.name}
								</option>
							))}
						</select>
					) : null}

					{operate !== undefined ? (
						<Button
							data-acp-session-refresh=""
							onClick={() => controlAction.run((ctx) => operate.refreshModels({}, ctx))}
							pending={controlAction.pending}
						>
							Refresh
						</Button>
					) : null}

					{operate !== undefined && session.capabilities.forkSession && session.acpSessionId ? (
						<Button
							data-acp-session-fork=""
							onClick={() => controlAction.run((ctx) => operate.fork({}, ctx))}
							pending={controlAction.pending}
						>
							Fork
						</Button>
					) : null}
				</div>
			</div>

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

			{/* Live Streaming Transcript */}
			<SessionTranscript items={session.transcript} quote={operate ? quote : undefined} />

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

			{/* Prompt Composer + Stop/Cancel */}
			<div
				className={styles.composerBox}
				data-acp-composer=""
				data-acp-empty={
					operate &&
					!busy &&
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
					placeholder="Ask the ACP agent…"
					title="Enter to send, Shift+Enter or Ctrl+Enter for new line"
					rows={3}
					value={promptText}
				/>
				<div className={styles.spaceBetween} data-acp-actions="">
					{operate && (
						<div className={styles.row} data-acp-extras="">
							{!reading && <BrowseContext workspace={workspace} surface="acp" insert={insertReference} />}
							<button type="button" className={styles.action} disabled={reading} onClick={pasteText}>
								Paste text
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
					<div className={styles.row}>
						{stop !== undefined &&
						(session.status === "running" ||
							session.status === "waiting_permission" ||
							session.status === "waiting_elicitation") ? (
							<Button
								data-acp-cancel=""
								onClick={() => controlAction.run((ctx) => stop.cancel({}, ctx))}
								pending={controlAction.pending}
							>
								Stop
							</Button>
						) : null}
						{operate !== undefined ? (
							<Button data-acp-send="" disabled={!canSend} onClick={handleSend} pending={promptAction.pending}>
								Send
							</Button>
						) : null}
					</div>
				</div>
			</div>

			{/* Usage & Speed Footer */}
			<div className={styles.usageFooter} data-acp-usage-footer="">
				<span data-acp-usage-tokens="">
					Tokens: in {session.usage.inputTokens.toLocaleString()} · out{" "}
					{session.usage.outputTokens.toLocaleString()}
					{session.usage.cachedTokens > 0 ? ` · cached ${session.usage.cachedTokens.toLocaleString()}` : ""}
				</span>
				<span data-acp-usage-context="">
					Context: {session.usage.contextUsed.toLocaleString()} / {session.usage.contextSize.toLocaleString()}
				</span>
				<span data-acp-usage-perf="">
					{session.usage.costUsd > 0 ? `$${session.usage.costUsd.toFixed(4)} · ` : ""}
					{session.usage.tokensPerSecond > 0 ? `${session.usage.tokensPerSecond.toFixed(1)} tok/s · ` : ""}
					{session.usage.durationMs > 0 ? `${(session.usage.durationMs / 1000).toFixed(1)}s` : "0.0s"}
				</span>
			</div>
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
// Draft typing and permission inputs leave the transcript and formatted tool diffs alone.
const SessionTranscript = memo(function SessionTranscript({
	items,
	quote,
}: {
	readonly items: readonly AcpTranscriptItem[];
	quote: ((text: string) => void) | undefined;
}) {
	const scroller = useRef<HTMLDivElement>(null);
	const following = useRef(true);
	const last = items.at(-1);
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
							{item.thought ? (
								<details className={styles.thoughtBox} data-acp-thought="">
									<summary className={styles.preview}>
										Thinking · {item.thought.trim().split("\n", 1)[0]?.slice(0, 150)}
									</summary>
									<div className={styles.thoughtContent}>{item.thought}</div>
								</details>
							) : null}

							{item.tools.map((tool) => (
								<ToolCard key={tool.id} tool={tool} />
							))}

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

function ToolCard({ tool }: { readonly tool: AcpToolCallItem }) {
	return (
		<details className={styles.toolCard} data-acp-tool-card={tool.id}>
			<summary>
				<span className={styles.preview}>{tool.title || "Tool"}</span>
				<span className={styles.badge} data-acp-tool-status={tool.status}>
					{tool.status}
				</span>
			</summary>
			{tool.input ? <pre className={styles.diffBlock}>{tool.input}</pre> : null}
			{tool.output ? <pre className={styles.diffBlock}>{tool.output}</pre> : null}
			{tool.diffs.map((diff) => (
				<div data-acp-tool-diff={diff.path} key={diff.path}>
					<div className={styles.mono}>{diff.path}</div>
					<pre className={styles.diffBlock}>
						{diff.oldText !== undefined ? (
							<span className={styles.diffDel}>
								{diff.oldText
									.split("\n")
									.map((l) => `- ${l}`)
									.join("\n")}
								{"\n"}
							</span>
						) : null}
						<span className={styles.diffAdd}>
							{diff.newText
								.split("\n")
								.map((l) => `+ ${l}`)
								.join("\n")}
						</span>
					</pre>
				</div>
			))}
		</details>
	);
}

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
