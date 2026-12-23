// The context breakdown of one conversation: how full its window is, its tokens by kind, speed, time and cost, and a
// row per turn. Drawn by the chip's drawer and by the side view.

import { Button } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, type CompactionSettings, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { CompressIcon, ErrorLine, NotAvailable, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useMemo } from "react";
import { effectiveCompactionBudget } from "./compaction.ts";
import {
	CompactionDefaults,
	type GlobalCompaction,
	type LiveResponse,
	type ResponseRow,
	SessionStats,
	type ToolSpanRow,
	type Totals,
	UNKNOWN,
} from "./contract.ts";
import { cacheHitRate, meanTtft, tokensPerSecond } from "./figures.ts";
import { duration, money, orDash, percent, speed, tokens } from "./format.ts";
import { KINDS } from "./kinds.ts";
import styles from "./stats.module.css";
import { totalsOf, turnsOf } from "./turns.ts";
import { resolveContextWindow, usageFromViewEntries, type ViewUsageSummary } from "./view-usage.ts";

const READ_CHIP = ["responses", "live"] as const;
const READ_BREAKDOWN = ["responses", "toolSpans", "live"] as const;
const AGENT_READ = ["settings", "main", "model"] as const;
const CONV_READ = ["view"] as const;
const DEFAULTS_READ = ["value"] as const;
const EMPTY_PARAMS = {} as const;

/** A session's figures as its chip needs them (avoids subscribing to unused `toolSpans`). */
export function useSessionStats(session: SessionId) {
	const params = useMemo(() => ({ session }), [session]);
	return useHeld(SessionStats, params, READ_CHIP);
}

function useSessionBreakdown(session: SessionId) {
	const params = useMemo(() => ({ session }), [session]);
	return useHeld(SessionStats, params, READ_BREAKDOWN);
}

/** Of `conversation` (left out: the one that answered first, the session's main one), the rows. */
export function rowsOf(rows: readonly ResponseRow[], conversation: string | undefined): readonly ResponseRow[] {
	const of = conversation ?? rows[0]?.conversation;
	return rows.filter((row) => row.conversation === of);
}

export function Breakdown({
	session,
	conversation,
}: {
	readonly session: SessionId;
	readonly conversation: string | undefined;
}) {
	const hold = useSessionBreakdown(session);
	const agent = useSessionAgent(session, AGENT_READ);
	const sessionModels = useSessionModels(session, "own");
	const globalCompactionHold = useHeld(CompactionDefaults, EMPTY_PARAMS, DEFAULTS_READ);
	const resolvedConv: ConversationKey =
		(conversation as ConversationKey | undefined) ??
		(hold.kind === "ready"
			? (hold.held.data.responses.rows[0]?.conversation as ConversationKey | undefined)
			: undefined) ??
		(agent.kind === "ready" ? (agent.held.data.main ?? ROOT_MAIN) : ROOT_MAIN);
	const convParams = useMemo(() => ({ session, conversation: resolvedConv }), [session, resolvedConv]);
	const convHold = useHeld(AgentConversation, convParams, CONV_READ);
	const convView = convHold.kind === "ready" ? convHold.held.data.view : undefined;
	const viewEntries = (convView as { readonly entries?: readonly unknown[] } | undefined)?.entries;
	const viewUsage = useMemo(() => usageFromViewEntries(viewEntries), [viewEntries]);
	const convSetting = useMemo(() => {
		if (agent.kind !== "ready") return undefined;
		return agent.held.data.settings.rows.find((row) => row.conversation === resolvedConv);
	}, [agent, resolvedConv]);
	const activeModel = convSetting?.model ?? (agent.kind === "ready" ? agent.held.data.model : null);
	const globalCompaction =
		globalCompactionHold.kind === "ready"
			? (globalCompactionHold.held.data as { value?: GlobalCompaction | null }).value
			: undefined;
	const compactionSetting: CompactionSettings | null | undefined = useMemo(() => {
		if (convSetting?.compaction !== null && convSetting?.compaction !== undefined) return convSetting.compaction;
		if (globalCompaction !== null && globalCompaction !== undefined) {
			return {
				enabled: globalCompaction.enabled,
				...(globalCompaction.reserveTokens > 0 ? { reserveTokens: globalCompaction.reserveTokens } : {}),
				...(globalCompaction.keepRecentTokens > 0 ? { keepRecentTokens: globalCompaction.keepRecentTokens } : {}),
			};
		}
		return null;
	}, [convSetting?.compaction, globalCompaction]);
	const compactMethod = convHold.kind === "ready" ? convHold.held.can.configure?.compact : undefined;
	const modelRows = sessionModels.kind === "ready" ? sessionModels.rows : undefined;
	const fallbackWindow = resolveContextWindow(0, modelRows, activeModel, viewUsage.lastModel);

	switch (hold.kind) {
		case "loading":
			return null;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready": {
			const { responses, toolSpans, live } = hold.held.data;
			return (
				<Shown
					all={responses.rows}
					allSpans={toolSpans.rows}
					compactMethod={compactMethod}
					compactionSetting={compactionSetting}
					conversation={conversation}
					fallbackWindow={fallbackWindow}
					live={live}
					viewUsage={viewUsage}
				/>
			);
		}
	}
}

function Shown({
	all,
	allSpans,
	conversation,
	live,
	compactionSetting,
	compactMethod,
	viewUsage,
	fallbackWindow,
}: {
	readonly all: readonly ResponseRow[];
	readonly allSpans: readonly ToolSpanRow[];
	readonly conversation: string | undefined;
	readonly live: LiveResponse | null;
	readonly compactionSetting: CompactionSettings | null | undefined;
	readonly compactMethod: ((args: { instructions?: string }, ctx: never) => Promise<unknown>) | undefined;
	readonly viewUsage: ViewUsageSummary;
	readonly fallbackWindow: number;
}) {
	const rows = useMemo(() => rowsOf(all, conversation), [all, conversation]);
	const convId = conversation ?? all[0]?.conversation;
	const spans = useMemo(
		() => allSpans.filter((span) => convId === undefined || span.conversation === convId),
		[allSpans, convId],
	);
	const totals = useMemo(() => totalsOf(rows), [rows]);
	const turns = useMemo(() => turnsOf(rows), [rows]);
	const totalToolCalls = useMemo(() => rows.reduce((sum, row) => sum + row.toolCalls, 0), [rows]);
	const last = rows.at(-1);
	if (last === undefined) {
		if (viewUsage.replyCount > 0 || fallbackWindow > 0) {
			const fallbackTotals: Totals = {
				...totals,
				responses: viewUsage.replyCount,
				input: viewUsage.input,
				output: viewUsage.output,
				reasoning: viewUsage.reasoning,
				cacheRead: viewUsage.cacheRead,
				cacheWrite: viewUsage.cacheWrite,
				cost: viewUsage.cost,
			};
			return (
				<div className={`${styles.root} ${styles.breakdown}`} data-selectable="" data-stats-breakdown="">
					<div className={styles.summaryStrip} data-stats-summary-strip="">
						<span>
							<b>{viewUsage.replyCount}</b> replies
						</span>
						<span>
							<b>{orDash(cacheHitRate(fallbackTotals), percent)}</b> cache hit
						</span>
						<span>
							<b>{money(fallbackTotals.cost)}</b> spend
						</span>
					</div>
					<Context
						compactMethod={compactMethod}
						compactionSetting={compactionSetting}
						contextTokens={viewUsage.used}
						contextWindow={fallbackWindow}
					/>
					{viewUsage.replyCount > 0 ? <Tokens totals={fallbackTotals} /> : null}
					<p className={styles.note}>
						Detailed speed, TTFT, and slowest-operation timing are recorded automatically on every new reply.
					</p>
				</div>
			);
		}
		return (
			<div className={`${styles.root} ${styles.breakdown}`} data-stats-breakdown="">
				<p className={styles.empty}>
					{live === null ? "No responses yet. Send a message and its figures show here." : "Answering…"}
				</p>
			</div>
		);
	}
	return (
		<div className={`${styles.root} ${styles.breakdown}`} data-selectable="" data-stats-breakdown="">
			<div className={styles.summaryStrip} data-stats-summary-strip="">
				<span>
					<b>{turns.length}</b> turns
				</span>
				<span>
					<b>{totals.responses}</b> replies
				</span>
				<span>
					<b>{totalToolCalls}</b> tool calls
				</span>
				<span>
					<b>{orDash(cacheHitRate(totals), percent)}</b> cache hit
				</span>
				<span>
					<b>{money(totals.cost)}</b> spend
				</span>
			</div>
			<Context
				compactMethod={compactMethod}
				compactionSetting={compactionSetting}
				contextTokens={last.contextTokens}
				contextWindow={last.contextWindow || fallbackWindow}
			/>
			<Tokens totals={totals} />
			<Speed last={last} live={live} rows={rows} spans={spans} totals={totals} />
			<Turns rows={rows} />
			{all.length === rows.length ? null : (
				<p className={styles.note}>
					Whole session, subagents included: {tokens(sumOf(all))} tokens, {money(totalsOf(all).cost)}.
				</p>
			)}
		</div>
	);
}

/** The window: used vs compaction threshold, with 1-click Compact now. */
function Context({
	contextTokens,
	contextWindow,
	compactionSetting,
	compactMethod,
}: {
	readonly contextTokens: number;
	readonly contextWindow: number;
	readonly compactionSetting: CompactionSettings | null | undefined;
	readonly compactMethod: ((args: { instructions?: string }, ctx: never) => Promise<unknown>) | undefined;
}) {
	const action = useAction();
	const budget = effectiveCompactionBudget(contextTokens, contextWindow, compactionSetting);
	const runCompact = async () => {
		if (compactMethod === undefined) return;
		await action.run((ctx) => compactMethod({}, ctx as never));
	};
	return (
		<section className={styles.section} data-stats-context="">
			<div className={styles.sectionHead}>
				<h3>Context &amp; compaction</h3>
				{compactMethod === undefined ? null : (
					<Button disabled={action.pending} onClick={() => void runCompact()}>
						<CompressIcon />
						Compact now
					</Button>
				)}
			</div>
			<div className={styles.headline}>
				<strong>{budget.compactAt > 0 ? percent(budget.usedShare) : "–"}</strong>
				<span>
					{budget.used.toLocaleString("en-US")} of{" "}
					{budget.compactAt === 0
						? "an unknown size"
						: budget.enabled
							? `${budget.compactAt.toLocaleString("en-US")} compact-at (${tokens(budget.contextWindow)} window)`
							: `${budget.contextWindow.toLocaleString("en-US")} tokens (auto-compact off)`}
				</span>
			</div>
			<Meter share={budget.usedShare} />
			<ErrorLine text={action.error} />
		</section>
	);
}

/** A bar filled to `share`, warning from 80% and negative from 95%, as compaction nears. */
export function Meter({ share }: { readonly share: number }) {
	const level = share < 0.8 ? "neutral" : share < 0.95 ? "warning" : "negative";
	return (
		<span aria-hidden className={styles.meter}>
			<span className={styles.fill} data-level={level} style={{ display: "block", inlineSize: `${share * 100}%` }} />
		</span>
	);
}

/** Every token the conversation was charged for, by kind. */
function Tokens({ totals }: { readonly totals: Totals }) {
	const all = totals.input + totals.output + totals.cacheRead + totals.cacheWrite;
	const share = (value: number) => (all === 0 ? "–" : percent(value / all));
	return (
		<section className={styles.section} data-stats-tokens="">
			<h3>Tokens in this conversation</h3>
			<span aria-hidden className={styles.stack}>
				{KINDS.map(({ key }) =>
					totals[key] === 0 ? null : <span data-kind={key} key={key} style={{ flexGrow: totals[key] / all }} />,
				)}
			</span>
			<dl className={styles.rows}>
				{KINDS.map(({ key, label }) => (
					<div data-kind={key} key={key}>
						<dt>
							<span className={styles.swatch} />
							{label}
						</dt>
						<dd>{totals[key].toLocaleString("en-US")}</dd>
						<dd>{share(totals[key])}</dd>
					</div>
				))}
				<div>
					<dt className={styles.sub}>Reasoning, part of output</dt>
					<dd>{totals.reasoning.toLocaleString("en-US")}</dd>
					<dd>{totals.output === 0 ? "–" : `${percent(totals.reasoning / totals.output)} of output`}</dd>
				</div>
				<div>
					<dt>Cache hit rate</dt>
					<dd>{orDash(cacheHitRate(totals), percent)}</dd>
					<dd>of the prompt</dd>
				</div>
			</dl>
		</section>
	);
}

function Speed({
	rows,
	spans,
	last,
	totals,
	live,
}: {
	readonly rows: readonly ResponseRow[];
	readonly spans: readonly ToolSpanRow[];
	readonly last: ResponseRow;
	readonly totals: Totals;
	readonly live: LiveResponse | null;
}) {
	const answering = live !== null && live.conversation === last.conversation;
	const now = answering ? liveSpeed(live) : lastSpeed(last);
	const first = answering ? live.ttftMs : last.ttftMs;
	const responseMs = rows.reduce((sum, row) => sum + row.durationMs, 0);
	const totalActiveMs = responseMs + totals.toolMs;
	const slowest = useMemo(() => [...spans].sort((a, b) => b.durationMs - a.durationMs).slice(0, 12), [spans]);
	const maxSpanMs = slowest[0]?.durationMs ?? 0;
	const billed = rows.every((row) => row.costBilled);
	const catalog = rows.every((row) => !row.costBilled);
	return (
		<section className={styles.section} data-stats-speed="">
			<h3>Speed, time and cost</h3>
			<div className={styles.tiles}>
				<Tile
					label={answering ? "Now (estimate)" : "Last response"}
					note={`${orDash(tokensPerSecond(totals), speed)} on average`}
					value={orDash(now, speed)}
				/>
				<Tile
					label="First token (approx.)"
					note={`${orDash(meanTtft(totals), duration)} on average`}
					value={first === UNKNOWN ? "–" : duration(first)}
				/>
				<Tile label="Response time" note={`${totals.responses} responses`} value={duration(responseMs)} />
				<Tile
					label="Tool time"
					note={`${rows.reduce((sum, row) => sum + row.toolCalls, 0)} calls`}
					value={duration(totals.toolMs)}
				/>
				<Tile
					label="Cost"
					note={billed ? "billed by the provider" : catalog ? "from catalog prices" : "billed and catalog prices"}
					value={money(totals.cost)}
				/>
			</div>
			{totalActiveMs > 0 && totals.toolMs > 0 ? (
				<div className={styles.splitWrap} data-stats-time-split="">
					<div className={styles.splitLegend}>
						<span>Model {percent(responseMs / totalActiveMs)}</span>
						<span>Tools {percent(totals.toolMs / totalActiveMs)}</span>
					</div>
					<span aria-hidden className={styles.stack}>
						<span data-kind="input" style={{ flexGrow: responseMs / totalActiveMs }} />
						<span data-kind="output" style={{ flexGrow: totals.toolMs / totalActiveMs }} />
					</span>
				</div>
			) : null}
			{slowest.length > 0 ? (
				<details className={styles.slowOps} data-stats-slow-ops="">
					<summary>Slowest operations ({slowest.length})</summary>
					<ul className={styles.slowOpsList}>
						{slowest.map((span) => (
							<li key={span.id}>
								<span className={styles.slowOpName} data-error={span.isError ? "" : undefined}>
									{span.toolName}
									{span.isError ? " (error)" : ""}
								</span>
								<span aria-hidden className={styles.meter}>
									<span
										className={styles.fill}
										data-level={span.isError ? "negative" : "neutral"}
										style={{
											display: "block",
											inlineSize: `${maxSpanMs > 0 ? Math.max(4, (span.durationMs / maxSpanMs) * 100) : 0}%`,
										}}
									/>
								</span>
								<span className={styles.slowOpDur}>{duration(span.durationMs)}</span>
							</li>
						))}
					</ul>
				</details>
			) : null}
		</section>
	);
}

function Tile({ label, value, note }: { readonly label: string; readonly value: string; readonly note: string }) {
	return (
		<div className={styles.tile}>
			<span>{label}</span>
			<strong>{value}</strong>
			<span>{note}</span>
		</div>
	);
}

/** A row per turn, the newest first. */
function Turns({ rows }: { readonly rows: readonly ResponseRow[] }) {
	const turns = useMemo(() => turnsOf(rows), [rows]);
	return (
		<section className={styles.section} data-stats-turns="">
			<h3>Turns</h3>
			<div className={styles.tableWrap}>
				<table className={styles.table}>
					<thead>
						<tr>
							<th>#</th>
							<th>Cost</th>
							<th>Speed</th>
							<th>First token</th>
							<th>Input</th>
							<th>Output</th>
							<th>Reasoning</th>
							<th>Cache read</th>
							<th>Cache write</th>
							<th>Cache hit</th>
							<th>Responses</th>
							<th>Tools</th>
							<th>Context</th>
							<th data-text="">Model</th>
						</tr>
					</thead>
					<tbody>
						{turns
							.map((turn, at) => ({ turn, number: at + 1 }))
							.reverse()
							.map(({ turn: { turn, totals, responseMs, toolCalls, contextTokens, model }, number }) => (
								<tr data-stats-turn={number} key={turn}>
									<td>{number}</td>
									<td>{money(totals.cost)}</td>
									<td>{orDash(tokensPerSecond(totals), speed)}</td>
									<td>{orDash(meanTtft(totals), duration)}</td>
									<td>{tokens(totals.input)}</td>
									<td>{tokens(totals.output)}</td>
									<td>{tokens(totals.reasoning)}</td>
									<td>{tokens(totals.cacheRead)}</td>
									<td>{tokens(totals.cacheWrite)}</td>
									<td>{orDash(cacheHitRate(totals), percent)}</td>
									<td>
										{totals.responses} · {duration(responseMs)}
									</td>
									<td>{toolCalls === 0 ? "–" : `${toolCalls} · ${duration(totals.toolMs)}`}</td>
									<td>{tokens(contextTokens)}</td>
									<td data-text="">{model}</td>
								</tr>
							))}
					</tbody>
				</table>
			</div>
		</section>
	);
}

/** The newest response's speed. */
export function lastSpeed(row: ResponseRow): number | undefined {
	return row.durationMs === 0 || row.output === 0 ? undefined : row.output / (row.durationMs / 1000);
}

/** The speed of the response under way, estimated from what streamed; `undefined` before anything did. */
export function liveSpeed(live: LiveResponse): number | undefined {
	return live.elapsedMs === 0 || live.approxTokens === 0 ? undefined : live.approxTokens / (live.elapsedMs / 1000);
}

function sumOf(rows: readonly ResponseRow[]): number {
	const { input, output, cacheRead, cacheWrite } = totalsOf(rows);
	return input + output + cacheRead + cacheWrite;
}
