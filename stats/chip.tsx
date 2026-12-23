// Radial context & compaction chip in every session's composer:
// - Pixel-aligned with composer controls (`block-size: 26px; align-self: center`)
// - Compact radial progress ring filled against the effective compaction threshold (`contextWindow - reserveTokens`)
// - Seamless live fallback to `AgentConversation.view.entries` + `useSessionModels` when `stats` has no recorded
//   rows yet (e.g. older sessions or brand-new sessions), so usage and per-thread `Compact at` controls ALWAYS work
// - Supports per-thread `Compact at` presets/custom limit (`setCompaction`), 1-click `Compact now`, and links
//   directly to Global Default Compaction (`Settings → Compaction`) and the full Session Telemetry Dashboard.

import { Button, Drawer, IconButton } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, type CompactionSettings, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import {
	CloseIcon,
	CompressIcon,
	ErrorLine,
	navigate,
	Popover,
	useAction,
	useHeld,
	usePopup,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute } from "@earendil-works/pi-roam/v1/web/chrome";
import { useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo, useState } from "react";
import { Breakdown, lastSpeed, liveSpeed, rowsOf, useSessionStats } from "./breakdown.tsx";
import {
	type CompactionLevel,
	compactionPresetsFor,
	effectiveCompactionBudget,
	parseCompactAtInput,
	reserveFromCompactAt,
} from "./compaction.ts";
import { CompactionDefaults, type GlobalCompaction, UNKNOWN } from "./contract.ts";
import { StatsChip, type StatsChipProps } from "./contract.web.ts";
import { duration, money, orDash, percent, speed, tokens } from "./format.ts";
import { KINDS } from "./kinds.ts";
import styles from "./stats.module.css";
import { totalsOf } from "./turns.ts";
import { resolveContextWindow, usageFromViewEntries } from "./view-usage.ts";

const AGENT_READ = ["settings", "model"] as const;
const CONV_READ = ["view"] as const;
const DEFAULTS_READ = ["value"] as const;
const EMPTY_PARAMS = {} as const;

/** The chip in every session's composer; nothing on a new session's screen. */
export function ComposerChip({ where }: ComposerButtonProps) {
	return where.session === undefined ? null : <StatsChip conversation={where.conversation} session={where.session} />;
}

export function Chip({ session, conversation }: StatsChipProps) {
	const popup = usePopup();
	const sheet = useSheet();
	const hold = useSessionStats(session);
	const agent = useSessionAgent(session, AGENT_READ);
	const sessionModels = useSessionModels(session, "own");
	const globalCompactionHold = useHeld(CompactionDefaults, EMPTY_PARAMS, DEFAULTS_READ);

	const data = hold.kind === "ready" ? hold.held.data : undefined;
	const all = data?.responses.rows;
	const rows = useMemo(() => (all === undefined ? undefined : rowsOf(all, conversation)), [all, conversation]);
	const recordedTotals = useMemo(() => (rows === undefined ? undefined : totalsOf(rows)), [rows]);

	const convKey: ConversationKey =
		(conversation as ConversationKey | undefined) ??
		(rows?.[0]?.conversation as ConversationKey | undefined) ??
		ROOT_MAIN;

	const convParams = useMemo(() => ({ session, conversation: convKey }), [session, convKey]);
	const convHold = useHeld(AgentConversation, convParams, CONV_READ);

	const convView = convHold.kind === "ready" ? convHold.held.data.view : undefined;
	const viewEntries = (convView as { readonly entries?: readonly unknown[] } | undefined)?.entries;
	const viewUsage = useMemo(() => usageFromViewEntries(viewEntries), [viewEntries]);

	const convSetting = useMemo(() => {
		if (agent.kind !== "ready") return undefined;
		return agent.held.data.settings.rows.find((row) => row.conversation === convKey);
	}, [agent, convKey]);

	const activeModel = convSetting?.model ?? (agent.kind === "ready" ? agent.held.data.model : null);
	const threadCompaction = convSetting?.compaction;
	const globalCompaction =
		globalCompactionHold.kind === "ready"
			? (globalCompactionHold.held.data as { value?: GlobalCompaction | null }).value
			: undefined;

	// Effective compaction cascade: per-thread override -> global Pi default -> Pi Durable built-in default.
	const effectiveSetting: CompactionSettings | null | undefined = useMemo(() => {
		if (threadCompaction !== null && threadCompaction !== undefined) return threadCompaction;
		if (globalCompaction !== null && globalCompaction !== undefined) {
			return {
				enabled: globalCompaction.enabled,
				...(globalCompaction.reserveTokens > 0 ? { reserveTokens: globalCompaction.reserveTokens } : {}),
				...(globalCompaction.keepRecentTokens > 0 ? { keepRecentTokens: globalCompaction.keepRecentTokens } : {}),
			};
		}
		return null;
	}, [threadCompaction, globalCompaction]);

	const setCompaction = agent.kind === "ready" ? agent.held.can.configure?.setCompaction : undefined;
	const compactMethod = convHold.kind === "ready" ? convHold.held.can.configure?.compact : undefined;
	const isCompacting =
		convView !== undefined &&
		typeof convView === "object" &&
		convView !== null &&
		"compacting" in convView &&
		Boolean((convView as { compacting?: unknown }).compacting);

	if (rows === undefined || recordedTotals === undefined) return null;

	const hasRecorded = rows.length > 0;
	const last = rows.at(-1);
	const live = data?.live ?? null;
	const answering = live !== null && (conversation === undefined || live.conversation === conversation);

	const totals = hasRecorded
		? recordedTotals
		: {
				...recordedTotals,
				responses: viewUsage.replyCount,
				input: viewUsage.input,
				output: viewUsage.output,
				reasoning: viewUsage.reasoning,
				cacheRead: viewUsage.cacheRead,
				cacheWrite: viewUsage.cacheWrite,
				cost: viewUsage.cost,
			};

	const used = hasRecorded ? (last?.contextTokens ?? 0) : viewUsage.used;
	const modelRows = sessionModels.kind === "ready" ? sessionModels.rows : undefined;
	const windowSize = resolveContextWindow(last?.contextWindow, modelRows, activeModel, viewUsage.lastModel);
	const budget = effectiveCompactionBudget(used, windowSize, effectiveSetting);
	const settled = last === undefined ? undefined : lastSpeed(last);
	const now = (answering ? liveSpeed(live) : undefined) ?? settled;
	const first = answering && live.ttftMs !== UNKNOWN ? live.ttftMs : (last?.ttftMs ?? UNKNOWN);

	return (
		<>
			<Popover.Root popup={popup}>
				<Popover.Trigger
					aria-label={`Context ${budget.compactAt > 0 ? percent(budget.usedShare) : "–"}, ${orDash(now, speed)}, ${money(totals.cost)}. Open context and compaction`}
					className={styles.chip}
					data-stats-chip={answering ? "live" : "idle"}
				>
					<RadialRing compacting={isCompacting} level={budget.level} share={budget.usedShare} />
					{answering ? <span aria-hidden className={styles.live} /> : null}
					<span>{budget.compactAt > 0 ? percent(budget.usedShare) : orDash(now, speed)}</span>
					{budget.compactAt > 0 && now !== undefined ? <span className={styles.wide}>{speed(now)}</span> : null}
					{first === UNKNOWN ? null : <span className={styles.wide}>TTFT {duration(first)}</span>}
				</Popover.Trigger>
				<Popover.Portal>
					<Popover.Positioner align="end" side="top" sideOffset={8}>
						<Popover.Popup
							aria-label="Context and compaction"
							className={styles.ctxPop}
							data-stats-context-popover=""
						>
							<ContextPopoverBody
								budget={budget}
								compactMethod={compactMethod}
								compactionSetting={threadCompaction}
								convKey={convKey}
								hasThreadOverride={threadCompaction !== null && threadCompaction !== undefined}
								isCompacting={isCompacting}
								onClosePopover={() => popup.onOpenChange(false)}
								onOpenDashboard={() => {
									popup.onOpenChange(false);
									sheet.open("breakdown");
								}}
								session={session}
								setCompaction={setCompaction}
								totals={totals}
							/>
						</Popover.Popup>
					</Popover.Positioner>
				</Popover.Portal>
			</Popover.Root>
			<Drawer.Root
				onOpenChange={(open) => (open ? undefined : sheet.close())}
				open={sheet.isOpen("breakdown")}
				swipeDirection="right"
			>
				<Drawer.Portal>
					<Drawer.Backdrop />
					<Drawer.Viewport>
						<Drawer.Popup className={styles.drawer} data-stats-drawer="">
							<div className={styles.drawerHead}>
								<Drawer.Title>Session telemetry</Drawer.Title>
								<IconButton aria-label="Close" hierarchy="tertiary" onClick={sheet.close}>
									<CloseIcon />
								</IconButton>
							</div>
							<Breakdown conversation={conversation} session={session} />
						</Drawer.Popup>
					</Drawer.Viewport>
				</Drawer.Portal>
			</Drawer.Root>
		</>
	);
}

/** Crisp 16×16 SVG radial progress ring filled against the effective compaction threshold. */
export function RadialRing({
	share,
	level,
	compacting = false,
}: {
	readonly share: number;
	readonly level: CompactionLevel;
	readonly compacting?: boolean;
}) {
	const r = 6;
	const c = 2 * Math.PI * r;
	const offset = c * (1 - Math.max(0, Math.min(1, share)));
	return (
		<svg
			aria-hidden="true"
			className={styles.radial}
			data-compacting={compacting ? "" : undefined}
			data-level={level}
			height="16"
			viewBox="0 0 16 16"
			width="16"
		>
			<circle className={styles.radialTrack} cx="8" cy="8" fill="none" r={r} strokeWidth="2.1" />
			<circle
				className={styles.radialFill}
				cx="8"
				cy="8"
				fill="none"
				r={r}
				strokeDasharray={c}
				strokeDashoffset={offset}
				strokeLinecap="round"
				strokeWidth="2.1"
				transform="rotate(-90 8 8)"
			/>
		</svg>
	);
}

function ContextPopoverBody({
	budget,
	totals,
	compactionSetting,
	hasThreadOverride,
	convKey,
	isCompacting,
	setCompaction,
	compactMethod,
	onClosePopover,
	onOpenDashboard,
}: {
	readonly session: SessionId;
	readonly convKey: ConversationKey;
	readonly budget: ReturnType<typeof effectiveCompactionBudget>;
	readonly totals: ReturnType<typeof totalsOf>;
	readonly compactionSetting: CompactionSettings | null | undefined;
	readonly hasThreadOverride: boolean;
	readonly isCompacting: boolean;
	readonly setCompaction:
		| ((
				args: { conversation: ConversationKey; compaction: CompactionSettings | null },
				ctx: never,
		  ) => Promise<unknown>)
		| undefined;
	readonly compactMethod: ((args: { instructions?: string }, ctx: never) => Promise<unknown>) | undefined;
	readonly onClosePopover: () => void;
	readonly onOpenDashboard: () => void;
}) {
	const modalHref = useModalRouteHref();
	const [editingLimit, setEditingLimit] = useState(false);
	const [customDraft, setCustomDraft] = useState("");
	const [showNotes, setShowNotes] = useState(false);
	const [instructions, setInstructions] = useState("");
	const [notice, setNotice] = useState<string>();
	const action = useAction();

	const totalBilled = totals.input + totals.output + totals.cacheRead + totals.cacheWrite;
	const presets = useMemo(() => compactionPresetsFor(budget.contextWindow), [budget.contextWindow]);

	const applyPreset = async (target: number | "default" | "off") => {
		if (setCompaction === undefined) return;
		setNotice(undefined);
		const next: CompactionSettings | null =
			target === "default"
				? null
				: target === "off"
					? { ...(compactionSetting ?? {}), enabled: false }
					: {
							...(compactionSetting ?? {}),
							enabled: true,
							reserveTokens: reserveFromCompactAt(budget.contextWindow, target),
						};
		const res = await action.run((ctx) => setCompaction({ conversation: convKey, compaction: next }, ctx as never));
		if (res.kind === "done") {
			setEditingLimit(false);
			setCustomDraft("");
		}
	};

	const applyCustom = async () => {
		const parsed = parseCompactAtInput(customDraft);
		if (parsed === undefined) {
			setNotice("Enter a limit like 256k or 400k (min 4k).");
			return;
		}
		await applyPreset(parsed);
	};

	const runCompactNow = async () => {
		if (compactMethod === undefined) return;
		setNotice(undefined);
		const trimmed = instructions.trim();
		const res = await action.run((ctx) =>
			compactMethod(trimmed === "" ? {} : { instructions: trimmed }, ctx as never),
		);
		if (res.kind === "done") {
			setInstructions("");
			setShowNotes(false);
			setNotice("Compaction requested.");
		}
	};

	return (
		<div className={styles.ctxBody}>
			<div className={styles.ctxHead}>
				<strong>Context</strong>
				<span>
					{budget.compactAt > 0
						? `${tokens(budget.used)} / ${tokens(budget.compactAt)} used (${percent(budget.usedShare)})`
						: `${tokens(budget.used)} used`}
				</span>
			</div>

			{totalBilled > 0 ? (
				<span aria-hidden className={styles.ctxStack}>
					{KINDS.map(({ key }) =>
						totals[key] === 0 ? null : (
							<span data-kind={key} key={key} style={{ flexGrow: totals[key] / totalBilled }} />
						),
					)}
				</span>
			) : (
				<span aria-hidden className={styles.meter}>
					<span
						className={styles.fill}
						data-level={budget.level}
						style={{ display: "block", inlineSize: `${budget.usedShare * 100}%` }}
					/>
				</span>
			)}

			<dl className={styles.ctxList}>
				{KINDS.map(({ key, label }) => (
					<div data-kind={key} key={key}>
						<dt>
							<span className={styles.swatch} />
							{label}
						</dt>
						<dd>{tokens(totals[key])}</dd>
					</div>
				))}
				{totals.reasoning > 0 ? (
					<div>
						<dt className={styles.ctxSub}>Reasoning (in output)</dt>
						<dd>{tokens(totals.reasoning)}</dd>
					</div>
				) : null}
				<div>
					<dt>Session spend</dt>
					<dd>{money(totals.cost)}</dd>
				</div>
			</dl>

			<div className={styles.compactBox} data-stats-compact-box="">
				<button
					aria-expanded={editingLimit}
					className={styles.compactRow}
					disabled={setCompaction === undefined}
					onClick={() => setEditingLimit((open) => !open)}
					title={
						setCompaction === undefined
							? "Editor access required to change compaction"
							: "Adjust compaction threshold for this thread"
					}
					type="button"
				>
					<span>Compact at {hasThreadOverride ? <em className={styles.threadTag}>this thread</em> : null}</span>
					<strong>
						{!budget.enabled
							? "Auto-compact off"
							: budget.compactAt > 0
								? `${tokens(budget.compactAt)} / ${tokens(budget.contextWindow)}`
								: "Default"}
					</strong>
				</button>

				{editingLimit && setCompaction !== undefined ? (
					<div className={styles.compactEdit}>
						<div className={styles.presetRow}>
							{presets.map((preset) => (
								<button
									className={styles.presetBtn}
									disabled={action.pending}
									key={preset.label}
									onClick={() => void applyPreset(preset.target)}
									type="button"
								>
									{preset.label}
								</button>
							))}
						</div>
						{budget.contextWindow > 0 ? (
							<div className={styles.customLimitRow}>
								<input
									aria-label="Custom compact-at tokens"
									className={styles.compactInput}
									onChange={(e) => setCustomDraft(e.currentTarget.value)}
									onKeyDown={(e) => {
										if (e.key === "Enter") {
											e.preventDefault();
											void applyCustom();
										}
									}}
									placeholder="Custom (e.g. 300k)"
									type="text"
									value={customDraft}
								/>
								<Button
									disabled={action.pending || customDraft.trim() === ""}
									onClick={() => void applyCustom()}
								>
									Set
								</Button>
							</div>
						) : null}
					</div>
				) : null}

				{compactMethod !== undefined ? (
					<div className={styles.compactActions}>
						{showNotes ? (
							<input
								aria-label="Compaction instructions"
								className={styles.compactInput}
								onChange={(e) => setInstructions(e.currentTarget.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter") {
										e.preventDefault();
										void runCompactNow();
									}
								}}
								placeholder="Optional focus for summary…"
								type="text"
								value={instructions}
							/>
						) : null}
						<div className={styles.compactBtnRow}>
							<button className={styles.linkBtn} onClick={() => setShowNotes((was) => !was)} type="button">
								{showNotes ? "Hide instructions" : "+ Instructions"}
							</button>
							<Button disabled={isCompacting || action.pending} onClick={() => void runCompactNow()}>
								<CompressIcon />
								{isCompacting ? "Compacting…" : "Compact now"}
							</Button>
						</div>
					</div>
				) : null}
			</div>

			{notice ? <p className={styles.ctxNotice}>{notice}</p> : null}
			<ErrorLine text={action.error} />

			<div className={styles.ctxFoot}>
				<a
					className={styles.linkBtn}
					href={modalHref(MeModalRoute, ["compaction"])}
					onClick={(event) => {
						if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
						event.preventDefault();
						onClosePopover();
						navigate(modalHref(MeModalRoute, ["compaction"]));
					}}
				>
					Global default…
				</a>
				<button className={styles.linkBtn} onClick={onOpenDashboard} type="button">
					Session telemetry →
				</button>
			</div>
		</div>
	);
}
