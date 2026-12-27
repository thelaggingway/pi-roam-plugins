// The Stats app: every session's responses over a range, for the owner. The server sums; the page asks again when the
// range changes or a response was recorded.

import { SegmentedControl } from "@earendil-works/elanor-react";
import { epochOf, type SessionId, type ThingId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type Held,
	NotAvailable,
	preHoldLocate,
	useAction,
	useHeld,
	useLinks,
	usePreHold,
	useTargetNames,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";
import type { AscendViewProps } from "../ascend/contract.web.ts";
import { prepareSession as prepareUnlisted } from "../shared/sessions/ahead.ts";
import { Bars, Columns, Legend, type Step } from "./charts.tsx";
import { type ModelTotals, type Report, StatsHistory, type Totals } from "./contract.ts";
import { bucketStart, cacheHitRate, meanTtft, tokensPerSecond } from "./figures.ts";
import { axisMoney, duration, money, orDash, percent, speed, tokens } from "./format.ts";
import { historyRefresh } from "./history-refresh.ts";
import { KINDS } from "./kinds.ts";
import styles from "./stats.module.css";

const HOUR = 3_600_000;
const RANGES = [
	{ key: "24h", label: "24 hours", steps: 24, bucket: "hour" },
	{ key: "7d", label: "7 days", steps: 7, bucket: "day" },
	{ key: "30d", label: "30 days", steps: 30, bucket: "day" },
	{ key: "90d", label: "90 days", steps: 90, bucket: "day" },
] as const;
type Range = (typeof RANGES)[number];

const READ = ["revision"] as const;
const NO_PARAMS = {};
const BY_KIND = KINDS.map(({ key, label }) => ({ kind: key, label }));
const SPEND = [{ label: "Spend", kind: "input" }] as const;

/** `openSession`: how the window around it opens a session; without one, its link does. */
export function HistoryApp({ openSession, prepareSession }: Opens) {
	const hold = useHeld(StatsHistory, NO_PARAMS, READ);
	switch (hold.kind) {
		case "loading":
			return <output className={styles.empty}>Loading session history…</output>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready":
			return (
				<History
					held={hold.held}
					openSession={openSession}
					prepareSession={prepareSession}
					revision={hold.held.data.revision}
				/>
			);
	}
}

/** The range's first step: the reader's hour or day so many before this one. */
function startOf(range: Range, now: number, offsetMinutes: number): number {
	const { bucket, steps } = range;
	const size = bucket === "hour" ? HOUR : 24 * HOUR;
	return bucketStart(now, { bucket, offsetMinutes }) - (steps - 1) * size;
}

type Opens = Partial<Pick<AscendViewProps, "openSession" | "prepareSession">>;

function History({
	held,
	revision,
	openSession,
	prepareSession,
}: Opens & {
	readonly held: Held<typeof StatsHistory, typeof READ>;
	readonly revision: number;
}) {
	const [range, setRange] = useState<Range>(RANGES[0]);
	const [answer, setAnswer] = useState<{ readonly range: Range; readonly since: number; readonly report: Report }>();
	const action = useAction(held);
	const { overlap } = action;
	const { report } = held.plain;
	const refresh = useMemo(
		() =>
			historyRefresh(async () => {
				const offsetMinutes = new Date().getTimezoneOffset();
				const since = startOf(range, Date.now(), offsetMinutes);
				const result = await overlap((ctx) =>
					report({ since: epochOf(since), bucket: range.bucket, offsetMinutes }, ctx),
				);
				return result.kind === "done" ? { range, since, report: result.value } : undefined;
			}, setAnswer),
		[range, overlap, report],
	);
	useEffect(() => refresh.stop, [refresh]);
	useEffect(() => refresh.changed(revision), [refresh, revision]);
	return (
		<main className={`${styles.root} ${styles.app}`} data-stats-history="">
			<div className={styles.page}>
				<header className={styles.pageHead}>
					{openSession === undefined ? <h1>Stats</h1> : <span />}
					<SegmentedControl.Root
						aria-label="Range"
						onValueChange={([key]) => setRange((now) => RANGES.find((one) => one.key === key) ?? now)}
						value={[range.key]}
					>
						{RANGES.map(({ key, label }) => (
							<SegmentedControl.Item key={key} value={key}>
								{label}
							</SegmentedControl.Item>
						))}
					</SegmentedControl.Root>
				</header>
				<ErrorLine text={action.error} />
				{answer === undefined || answer.range !== range ? (
					action.error === undefined ? (
						<output className={styles.empty}>Loading session history…</output>
					) : null
				) : answer.report.totals.responses === 0 ? (
					<p className={styles.empty}>No responses in this range.</p>
				) : (
					<Shown {...answer} openSession={openSession} prepareSession={prepareSession} />
				)}
			</div>
		</main>
	);
}

function Shown({
	range,
	since,
	report,
	openSession,
	prepareSession,
}: Opens & { readonly range: Range; readonly since: number; readonly report: Report }) {
	const { totals, models, sessions, sessionCount } = report;
	const steps = useMemo(() => stepsOf(range, since, report), [range, since, report]);
	const spend = useMemo(() => steps.map((step) => ({ ...step, values: [step.cost] })), [steps]);
	const names = useProviderNames(models);
	const unit = range.bucket === "hour" ? "per hour" : "per day";
	return (
		<>
			<Tiles sessionCount={sessionCount} totals={totals} />
			<div className={styles.grid}>
				<section className={styles.card} data-stats-chart="spend">
					<div className={styles.cardHead}>
						<h2>Spend {unit}</h2>
						<span>{money(totals.cost)} in all</span>
					</div>
					<Columns axis={axisMoney} format={money} label={`Spend ${unit}`} series={SPEND} steps={spend} />
				</section>
				<section className={styles.card} data-stats-chart="tokens">
					<div className={styles.cardHead}>
						<h2>Tokens {unit}</h2>
						<Legend />
					</div>
					<Columns format={tokens} label={`Tokens ${unit}, by kind`} series={BY_KIND} steps={steps} />
				</section>
				<section className={styles.card} data-stats-chart="speed">
					<div className={styles.cardHead}>
						<h2>Average speed by model</h2>
						<span>output tokens a second</span>
					</div>
					<Bars
						format={speed}
						rows={models.map((row) => ({ key: keyOf(row), label: names(row), value: tokensPerSecond(row) }))}
					/>
				</section>
				<section className={styles.card} data-stats-chart="ttft">
					<div className={styles.cardHead}>
						<h2>Average time to first token by model</h2>
						<span>approximate, lower is faster</span>
					</div>
					<Bars
						format={duration}
						rows={models.map((row) => ({ key: keyOf(row), label: names(row), value: meanTtft(row) }))}
					/>
				</section>
			</div>
			<section className={styles.card} data-stats-models="">
				<h2>Models</h2>
				<div className={styles.tableWrap}>
					<table className={styles.table}>
						<thead>
							<tr>
								<th>Model</th>
								<FigureHeads />
							</tr>
						</thead>
						<tbody>
							{models.map((row) => (
								<tr key={keyOf(row)}>
									<td>{names(row)}</td>
									<Figures of={row} />
								</tr>
							))}
						</tbody>
					</table>
				</div>
			</section>
			<Sessions count={sessionCount} openSession={openSession} prepareSession={prepareSession} rows={sessions} />
		</>
	);
}

function Tiles({ totals, sessionCount }: { readonly totals: Totals; readonly sessionCount: number }) {
	const all = totals.input + totals.output + totals.cacheRead + totals.cacheWrite;
	const tiles = [
		["Spend", money(totals.cost)],
		["Tokens", tokens(all)],
		["Cache hit rate", orDash(cacheHitRate(totals), percent)],
		["Average speed", orDash(tokensPerSecond(totals), speed)],
		["First token", orDash(meanTtft(totals), duration)],
		[
			"Responses",
			`${totals.responses.toLocaleString("en-US")} in ${sessionCount} ${sessionCount === 1 ? "session" : "sessions"}`,
		],
	] as const;
	return (
		<div className={styles.tiles}>
			{tiles.map(([label, value]) => (
				<div className={styles.tile} key={label}>
					<span>{label}</span>
					<strong>{value}</strong>
				</div>
			))}
		</div>
	);
}

function Sessions({
	rows,
	count,
	openSession,
	prepareSession,
}: Opens & { readonly rows: Report["sessions"]; readonly count: number }) {
	const links = useLinks();
	const preHold = usePreHold();
	const workspaces = useMemo(() => rows.map((row) => row.session as SessionId), [rows]);
	const things = useMemo(() => rows.map((row) => row.session as unknown as ThingId), [rows]);
	const names = useTargetNames(useMemo(() => ({ workspaces, things }), [workspaces, things]));
	return (
		<section className={styles.card} data-stats-sessions="">
			<div className={styles.cardHead}>
				<h2>Recent sessions</h2>
				{count > rows.length ? (
					<span>
						the newest {rows.length} of {count}
					</span>
				) : null}
			</div>
			<div className={styles.tableWrap}>
				<table className={styles.table}>
					<thead>
						<tr>
							<th>Session</th>
							<th data-text="">Last response</th>
							<th data-text="">Model</th>
							<FigureHeads />
						</tr>
					</thead>
					<tbody>
						{rows.map((row) => {
							const knownWs = names.workspaces.get(row.session);
							const knownThing =
								knownWs === undefined ? names.things.get(row.session as unknown as ThingId) : undefined;
							return (
								<tr key={row.session}>
									<td>
										{knownWs !== undefined ? (
											<a
												className={styles.name}
												onClick={(event) => {
													if (
														event.button !== 0 ||
														event.metaKey ||
														event.ctrlKey ||
														event.shiftKey ||
														event.altKey
													)
														return;
													event.preventDefault();
													if (openSession) openSession(row.session);
													else
														links.open(
															{ kind: "workspace", workspace: row.session },
															{ kind: "default" },
														);
												}}
												onPointerDown={(event) => {
													if (
														event.button !== 0 ||
														event.metaKey ||
														event.ctrlKey ||
														event.shiftKey ||
														event.altKey
													)
														return;
													if (openSession) prepareSession?.(row.session);
													else {
														preHoldLocate(preHold, { kind: "workspace", workspace: row.session });
														prepareUnlisted(preHold, row.session);
													}
												}}
												href={links.href(
													{ kind: "workspace", workspace: row.session },
													{ kind: "default" },
												)}
											>
												{knownWs.name}
											</a>
										) : knownThing !== undefined ? (
											<a
												className={styles.sessionLink}
												onClick={(event) => {
													if (
														event.button !== 0 ||
														event.metaKey ||
														event.ctrlKey ||
														event.shiftKey ||
														event.altKey
													)
														return;
													event.preventDefault();
													links.open(
														{ kind: "thing", workspace: knownThing.workspace, thing: knownThing.thing },
														{ kind: "default" },
													);
												}}
												href={links.href(
													{ kind: "thing", workspace: knownThing.workspace, thing: knownThing.thing },
													{ kind: "default" },
												)}
											>
												{knownThing.name} (ACP)
											</a>
										) : (
											<span className={styles.note}>{names.loading ? "…" : "Removed session"}</span>
										)}
									</td>
									<td data-text="">{WHEN.format(row.lastAt)}</td>
									<td data-text="">{row.model}</td>
									<Figures of={row} />
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
		</section>
	);
}

const WHEN = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

function FigureHeads() {
	return (
		<>
			<th>Cost</th>
			<th>Responses</th>
			<th>Input</th>
			<th>Output</th>
			<th>Reasoning</th>
			<th>Cache read</th>
			<th>Cache write</th>
			<th>Cache hit</th>
			<th>Speed</th>
			<th>First token</th>
			<th>Tool time</th>
		</>
	);
}

function Figures({ of }: { readonly of: Totals }) {
	return (
		<>
			<td>{money(of.cost)}</td>
			<td>{of.responses}</td>
			<td>{tokens(of.input)}</td>
			<td>{tokens(of.output)}</td>
			<td>{tokens(of.reasoning)}</td>
			<td>{tokens(of.cacheRead)}</td>
			<td>{tokens(of.cacheWrite)}</td>
			<td>{orDash(cacheHitRate(of), percent)}</td>
			<td>{orDash(tokensPerSecond(of), speed)}</td>
			<td>{orDash(meanTtft(of), duration)}</td>
			<td>{of.toolMs === 0 ? "–" : duration(of.toolMs)}</td>
		</>
	);
}

const keyOf = ({ provider, model }: ModelTotals) => `${provider}:${model}`;

/** Names a model with its provider's name as it is now, else as it was recorded. */
function useProviderNames(models: readonly ModelTotals[]): (row: ModelTotals) => string {
	// Cast: a provider's id is its thing's; one that isn't a thing's has no name here and keeps the recorded one.
	const things = useMemo(() => [...new Set(models.map((row) => row.provider as ThingId))], [models]);
	const names = useTargetNames(useMemo(() => ({ workspaces: [], things }), [things]));
	return ({ provider, providerName, model }) =>
		`${model} (${names.things.get(provider as ThingId)?.name ?? providerName})`;
}

/** Every step of the range, the empty ones too. */
function stepsOf(range: Range, since: number, report: Report): readonly (Step & { readonly cost: number })[] {
	const known = new Map<number, Report["buckets"][number]>(report.buckets.map((bucket) => [bucket.start, bucket]));
	const size = range.bucket === "hour" ? HOUR : 24 * HOUR;
	return Array.from({ length: range.steps }, (_, at) => {
		const start = since + at * size;
		const found = known.get(start);
		return {
			key: start,
			tick: (range.bucket === "hour" ? TICK_HOUR : TICK_DAY).format(start),
			name: (range.bucket === "hour" ? NAME_HOUR : NAME_DAY).format(start),
			values: KINDS.map(({ key }) => found?.[key] ?? 0),
			cost: found?.cost ?? 0,
		};
	});
}

const TICK_HOUR = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const TICK_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const NAME_HOUR = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
	hour: "2-digit",
	minute: "2-digit",
});
const NAME_DAY = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" });
