// Radial context & compaction chip in every session's composer:
// - Compact radial progress ring filled against the effective compaction threshold (`contextWindow - reserveTokens`)
// - Clicking opens a Capy-style Popover with real token breakdown, inline `Compact at` controls (`setCompaction`),
//   1-click `Compact now` (`AgentConversation.compact`), and a link to the full Session Telemetry Dashboard drawer.

import { Button, Drawer, IconButton } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, type CompactionSettings, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import {
	CloseIcon,
	CompressIcon,
	ErrorLine,
	Popover,
	useAction,
	useHeld,
	usePopup,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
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
import { UNKNOWN } from "./contract.ts";
import { StatsChip, type StatsChipProps } from "./contract.web.ts";
import { duration, money, orDash, percent, speed, tokens } from "./format.ts";
import { KINDS } from "./kinds.ts";
import styles from "./stats.module.css";
import { totalsOf } from "./turns.ts";

const AGENT_READ = ["settings", "main"] as const;
const CONV_READ = ["view"] as const;

/** The chip in every session's composer; nothing on a new session's screen. */
export function ComposerChip({ where }: ComposerButtonProps) {
	return where.session === undefined ? null : <StatsChip conversation={where.conversation} session={where.session} />;
}

export function Chip({ session, conversation }: StatsChipProps) {
	const popup = usePopup();
	const sheet = useSheet();
	const hold = useSessionStats(session);
	const agent = useSessionAgent(session, AGENT_READ);
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	const all = data?.responses.rows;
	const rows = useMemo(() => (all === undefined ? undefined : rowsOf(all, conversation)), [all, conversation]);
	const totals = useMemo(() => (rows === undefined ? undefined : totalsOf(rows)), [rows]);

	const convKey: ConversationKey =
		(conversation as ConversationKey | undefined) ??
		(rows?.[0]?.conversation as ConversationKey | undefined) ??
		(agent.kind === "ready" ? (agent.held.data.main ?? ROOT_MAIN) : ROOT_MAIN);

	const convParams = useMemo(() => ({ session, conversation: convKey }), [session, convKey]);
	const convHold = useHeld(AgentConversation, convParams, CONV_READ);

	const compactionSetting = useMemo<CompactionSettings | null | undefined>(() => {
		if (agent.kind !== "ready") return undefined;
		const entry = agent.held.data.settings.rows.find((row) => row.conversation === convKey);
		return entry?.compaction;
	}, [agent, convKey]);

	const setCompaction = agent.kind === "ready" ? agent.held.can.configure?.setCompaction : undefined;
	const compactMethod = convHold.kind === "ready" ? convHold.held.can.configure?.compact : undefined;
	const isCompacting =
		convHold.kind === "ready" &&
		typeof convHold.held.data.view === "object" &&
		convHold.held.data.view !== null &&
		"compacting" in convHold.held.data.view &&
		Boolean((convHold.held.data.view as { compacting?: unknown }).compacting);

	// Wait until stats have loaded; show radial once at least one response exists or compaction is controllable.
	if (rows === undefined || totals === undefined) return null;
	const last = rows.at(-1);
	const live = data?.live ?? null;
	const answering = live !== null && (conversation === undefined || live.conversation === conversation);
	const used = last?.contextTokens ?? 0;
	const windowSize = last?.contextWindow ?? 0;
	const budget = effectiveCompactionBudget(used, windowSize, compactionSetting);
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
								compactionSetting={compactionSetting}
								convKey={convKey}
								isCompacting={isCompacting}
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

/** Crisp 18×18 SVG radial progress ring filled against the effective compaction threshold. */
export function RadialRing({
	share,
	level,
	compacting = false,
}: {
	readonly share: number;
	readonly level: CompactionLevel;
	readonly compacting?: boolean;
}) {
	const r = 6.5;
	const c = 2 * Math.PI * r;
	const offset = c * (1 - Math.max(0, Math.min(1, share)));
	return (
		<svg
			aria-hidden="true"
			className={styles.radial}
			data-compacting={compacting ? "" : undefined}
			data-level={level}
			height="18"
			viewBox="0 0 18 18"
			width="18"
		>
			<circle className={styles.radialTrack} cx="9" cy="9" fill="none" r={r} strokeWidth="2.2" />
			<circle
				className={styles.radialFill}
				cx="9"
				cy="9"
				fill="none"
				r={r}
				strokeDasharray={c}
				strokeDashoffset={offset}
				strokeLinecap="round"
				strokeWidth="2.2"
				transform="rotate(-90 9 9)"
			/>
		</svg>
	);
}

function ContextPopoverBody({
	budget,
	totals,
	compactionSetting,
	convKey,
	isCompacting,
	setCompaction,
	compactMethod,
	onOpenDashboard,
}: {
	readonly session: SessionId;
	readonly convKey: ConversationKey;
	readonly budget: ReturnType<typeof effectiveCompactionBudget>;
	readonly totals: ReturnType<typeof totalsOf>;
	readonly compactionSetting: CompactionSettings | null | undefined;
	readonly isCompacting: boolean;
	readonly setCompaction:
		| ((
				args: { conversation: ConversationKey; compaction: CompactionSettings | null },
				ctx: never,
		  ) => Promise<unknown>)
		| undefined;
	readonly compactMethod: ((args: { instructions?: string }, ctx: never) => Promise<unknown>) | undefined;
	readonly onOpenDashboard: () => void;
}) {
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
							: "Adjust compaction threshold"
					}
					type="button"
				>
					<span>Compact at</span>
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
				<button className={styles.linkBtn} onClick={onOpenDashboard} type="button">
					Open session telemetry →
				</button>
			</div>
		</div>
	);
}
