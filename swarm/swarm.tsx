// Swarm: Spaces-inspired multi-worker orchestration. One Lead coordinates parallel workers with granular
// per-worker models, reasoning levels, machines/VMs, tool scopes, fresh/fork context, and optional ACP lanes.

import { Button, Input } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { LocationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	ChevronRightIcon,
	CloseIcon,
	ErrorLine,
	useAction,
	useHeld,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { LocationPicker, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AcpProviderKind } from "../acp/contract.ts";
import type { AscendViewProps } from "../ascend/contract.web.ts";
import pieces from "../shared/sessions/pieces.module.css";
import { SessionRow } from "../shared/sessions/row.tsx";
import { usePi, useSessions } from "../shared/sessions/sessions.ts";
import { MainTalk, Talk } from "../shared/sessions/talk.tsx";
import { type ContextMode, swarmMessage, type ToolScope, type WorkerSeat } from "./brief.ts";
import styles from "./swarm.module.css";
import { SWARMS_MAX, type SwarmRun, SwarmsPreference } from "./swarm.ts";

type Rows = Parameters<typeof ModelPicker>[0]["models"];

export function Swarm({ piece, onPiece }: AscendViewProps) {
	const pi = usePi();
	const sessions = useSessions(pi);
	const open = (session: string) => onPiece([session], "push");
	const [swarms] = usePreference(SwarmsPreference);
	const shown = swarms.find(({ session }) => session === piece[0]);
	if (shown !== undefined) return <SwarmPage key={shown.session} swarm={shown} />;
	const rows = swarms.flatMap((swarm) => {
		const session = sessions.rows.find(({ id }) => id === swarm.session);
		return session === undefined ? [] : [{ swarm, session }];
	});
	return (
		<div className={styles.scroll} data-ascend-swarm="">
			<div className={styles.wrap}>
				{pi === PI_WORKSPACE ? null : <NewSwarm onOpen={open} pi={pi} />}
				{rows.length === 0 ? null : (
					<section className={styles.card}>
						<h3>
							Your swarms <span>{rows.length}</span>
						</h3>
						{rows.map(({ session }) => (
							<SessionRow
								end={<span className={styles.kind}>Swarm</span>}
								key={session.id}
								onOpen={() => open(session.id)}
								session={session}
							/>
						))}
					</section>
				)}
			</div>
		</div>
	);
}

/** Starter worker lanes picked from whatever models this Pi offers. */
function firstWorkers(rows: Rows): WorkerSeat[] {
	const offered = (rows ?? []).flatMap(({ provider, models }) =>
		models.map(({ model }): ModelChoice => ({ provider, model, thinking: "medium" })),
	);
	const picked: WorkerSeat[] = [];
	for (const [name, pattern, lens, toolScope] of [
		["builder", /claude.*sonnet|gpt|deepseek/i, "implementation", "all"],
		["reviewer", /claude|gpt|qwen|glm/i, "review & verification", "read-only"],
	] as const) {
		const model = offered.find((one) => pattern.test(one.model) && !picked.some((s) => s.model.model === one.model));
		if (model !== undefined) picked.push({ name, model, lens, toolScope, context: "fresh" });
	}
	for (const model of offered) {
		if (picked.length >= 2) break;
		if (!picked.some((seat) => seat.model.model === model.model))
			picked.push({ name: `worker-${picked.length + 1}`, model, lens: "", toolScope: "all", context: "fresh" });
	}
	return picked;
}

const NO_READ = [] as const;
const SEATS_MAX = 8;
const TITLE_MAX = 80;

type Sending = { readonly swarm: SwarmRun; readonly text: string };

function NewSwarm({ pi, onOpen }: { readonly pi: WorkspaceId; readonly onOpen: (session: string) => void }) {
	const place = useWorkspace(pi, NO_READ);
	const make = place.kind === "ready" ? place.held.can.make : undefined;
	const offered = useSessionModels(pi, "new");
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const acpProviders = useThings(pi, { kind: AcpProviderKind });
	const acpRows = acpProviders.kind === "ready" ? acpProviders.rows : [];
	const [words, setWords] = useState("");
	const [ownSeats, setSeats] = useState<readonly WorkerSeat[]>();
	const [ownLead, setLead] = useState<ModelChoice>();
	const [location, setLocation] = useState<LocationChoice | null>(null);
	const [atOnce, setAtOnce] = useState(3);
	const [planFirst, setPlanFirst] = useState(true);
	const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set());
	const [sending, setSending] = useState<Sending>();
	const action = useAction();
	const seats = ownSeats ?? firstWorkers(models);
	const lead = ownLead ?? seats[0]?.model;
	const change = (at: number, next: Partial<WorkerSeat>) =>
		setSeats(seats.map((seat, each) => (each === at ? { ...seat, ...next } : seat)));
	const toggleExpand = (at: number) =>
		setExpanded((cur) => {
			const next = new Set(cur);
			if (!next.delete(at)) next.add(at);
			return next;
		});
	const start = async () => {
		if (make === undefined || lead === undefined) return;
		const said = words.trim();
		const title = said.split("\n")[0]!.slice(0, TITLE_MAX);
		const result = await action.run((ctx) =>
			make.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					name: title,
					input: { model: lead, ...(location === null ? {} : { location }) },
				},
				ctx,
			),
		);
		if (result.kind !== "done") return;
		const session = sessionOf(result.value.workspace);
		setSending({
			swarm: { session, title, at: Date.now() },
			text: swarmMessage(said, seats, { atOnce, planFirst }),
		});
	};
	return (
		<form
			className={styles.form}
			data-ascend-new-swarm=""
			onSubmit={(event) => {
				event.preventDefault();
				void start();
			}}
		>
			<header>
				<h2>Start a Swarm</h2>
				<span className={styles.kind}>Lead + parallel workers</span>
			</header>
			<p className={styles.quietLine}>
				Talk to one Lead orchestrator while workers execute in parallel — each with its own model, reasoning level,
				machine/VM, and tool scope.
			</p>
			<textarea
				aria-label="The job"
				onChange={(event) => setWords(event.currentTarget.value)}
				placeholder="Describe the job to split across workers…"
				rows={3}
				value={words}
			/>
			<fieldset>
				<legend>Workers</legend>
				{seats.map((seat, at) => {
					const openMore = expanded.has(at);
					const hasExtra =
						(seat.location !== undefined && seat.location !== null) ||
						(seat.toolScope !== undefined && seat.toolScope !== "all") ||
						seat.context === "fork" ||
						(seat.acpProviderId ?? "") !== "";
					return (
						// biome-ignore lint/suspicious/noArrayIndexKey: seat order is edited in place.
						<div className={styles.seatCard} key={at}>
							<div className={styles.seat}>
								<Input
									aria-label="Worker name"
									onChange={(event) => change(at, { name: event.currentTarget.value })}
									value={seat.name}
								/>
								<span className={styles.seatModel}>
									{(seat.acpProviderId ?? "") !== "" ? (
										<span className={styles.acpLaneTag}>ACP · {seat.acpProviderName || "Provider"}</span>
									) : (
										<ModelPicker
											models={models}
											onChange={(model) => change(at, { model })}
											value={seat.model}
											variant="ghost"
										/>
									)}
								</span>
								<Input
									aria-label="Role or lane"
									onChange={(event) => change(at, { lens: event.currentTarget.value })}
									placeholder="Role / lane (e.g. backend, tests)"
									value={seat.lens}
								/>
								<div className={styles.seatActions}>
									<button
										aria-expanded={openMore}
										aria-label={`Configure ${seat.name} machine, tools and context`}
										className={styles.moreBtn}
										data-active={hasExtra ? "" : undefined}
										onClick={() => toggleExpand(at)}
										title="Machine, tool scope, fresh/fork, ACP lane"
										type="button"
									>
										<ChevronRightIcon />
										<span>Options</span>
									</button>
									<button
										aria-label={`Remove ${seat.name}`}
										className={pieces.icon}
										disabled={seats.length <= 1}
										onClick={() => setSeats(seats.filter((_, each) => each !== at))}
										type="button"
									>
										<CloseIcon />
									</button>
								</div>
							</div>
							{openMore ? (
								<div className={styles.seatExtras}>
									{acpRows.length > 0 ? (
										<label className={styles.extraField}>
											<span>Runtime</span>
											<select
												onChange={(event) => {
													const id = event.currentTarget.value;
													const picked = acpRows.find((r) => r.thing === id);
													change(
														at,
														id === ""
															? { acpProviderId: "", acpProviderName: "" }
															: {
																	acpProviderId: id,
																	acpProviderName: picked?.name ?? "",
																	toolScope: "all",
																	context: "fresh",
																	location: undefined,
																},
													);
												}}
												value={seat.acpProviderId ?? ""}
											>
												<option value="">Pi subagent</option>
												{acpRows.map((row) => (
													<option key={row.thing} value={row.thing}>
														ACP · {row.name}
													</option>
												))}
											</select>
										</label>
									) : null}
									{(seat.acpProviderId ?? "") !== "" ? (
										<span className={styles.quietLine}>
											ACP lanes use the ACP provider's own tools, fresh context, and local host.
										</span>
									) : (
										<>
											<label className={styles.extraField}>
												<span>Tools</span>
												<select
													onChange={(event) =>
														change(at, { toolScope: event.currentTarget.value as ToolScope })
													}
													value={seat.toolScope ?? "all"}
												>
													<option value="all">All tools</option>
													<option value="read-only">Read-only</option>
													<option value="chat-only">Chat only</option>
												</select>
											</label>
											<label className={styles.extraField}>
												<span>Context</span>
												<select
													onChange={(event) =>
														change(at, { context: event.currentTarget.value as ContextMode })
													}
													value={seat.context ?? "fresh"}
												>
													<option value="fresh">Fresh</option>
													<option value="fork">Fork from Lead</option>
												</select>
											</label>
											<span className={styles.extraField}>
												<span>Machine</span>
												<LocationPicker
													look="phrase"
													onChange={(next) => change(at, { location: next })}
													takes="choice"
													value={seat.location ?? null}
													workspace={pi}
												/>
											</span>
										</>
									)}
								</div>
							) : null}
						</div>
					);
				})}
				{seats.length >= SEATS_MAX || lead === undefined ? null : (
					<button
						className={pieces.more}
						onClick={() =>
							setSeats([
								...seats,
								{
									name: `worker-${seats.length + 1}`,
									model: lead,
									lens: "",
									toolScope: "all",
									context: "fresh",
								},
							])
						}
						type="button"
					>
						<AddIcon /> Add worker
					</button>
				)}
			</fieldset>
			<div className={styles.foot}>
				{lead === undefined ? null : (
					<span className={styles.inline}>
						Lead <ModelPicker models={models} onChange={setLead} value={lead} variant="ghost" />
					</span>
				)}
				<span className={styles.inline}>
					Works in
					<LocationPicker look="phrase" onChange={setLocation} takes="choice" value={location} workspace={pi} />
				</span>
				<label className={styles.inline}>
					At once
					<select onChange={(event) => setAtOnce(Number(event.currentTarget.value))} value={atOnce}>
						{[1, 2, 3, 4, 6, 8].map((count) => (
							<option key={count}>{count}</option>
						))}
					</select>
				</label>
				<label className={styles.inline}>
					<input
						checked={planFirst}
						onChange={(event) => setPlanFirst(event.currentTarget.checked)}
						type="checkbox"
					/>
					Plan first
				</label>
				<span className={pieces.gap} />
				<Button
					disabled={words.trim() === "" || lead === undefined || make === undefined}
					pending={action.pending || sending !== undefined}
					type="submit"
				>
					Start Swarm
				</Button>
			</div>
			<ErrorLine text={action.error ?? (offered.kind === "failed" ? offered.error : undefined)} />
			{sending === undefined ? null : <FirstMessage {...sending} onSent={() => onOpen(sending.swarm.session)} />}
		</form>
	);
}

function FirstMessage({ swarm, text, onSent }: Sending & { readonly onSent: () => void }) {
	const session = swarm.session as SessionId;
	const feed = useHeld(AgentConversation, { session, conversation: ROOT_MAIN }, NO_READ);
	const send = feed.kind === "ready" ? feed.held.can.send : undefined;
	const [swarms, setSwarms] = usePreference(SwarmsPreference);
	const action = useAction();
	const begun = useRef(false);
	const go = useEffectEvent(async (submit: NonNullable<typeof send>) => {
		if (begun.current) return;
		begun.current = true;
		const result = await action.run(async (ctx) => {
			await submit.submit({ parts: [text], whenBusy: "followUp", requestId: `ascend-swarm-${session}` }, ctx);
			await setSwarms([swarm, ...swarms].slice(0, SWARMS_MAX), ctx);
		});
		if (result.kind === "done") onSent();
	});
	useEffect(() => {
		if (send !== undefined) void go(send);
	}, [send]);
	return <ErrorLine text={action.error ?? (feed.kind === "failed" ? feed.error : undefined)} />;
}

const SUBAGENTS = ["subagents"] as const;

function SwarmPage({ swarm }: { readonly swarm: SwarmRun }) {
	const session = swarm.session as SessionId;
	const agent = useSessionAgent(session, SUBAGENTS);
	const members = agent.kind === "ready" ? agent.held.data.subagents.rows.toReversed() : undefined;
	const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
	return (
		<div className={styles.run} data-ascend-swarm-run="">
			<section aria-label="Workers" className={styles.members}>
				{agent.kind === "failed" ? <ErrorLine text={agent.error} /> : null}
				{members === undefined || members.length > 0 ? null : (
					<p className={`${pieces.quiet} ${styles.membersEmpty}`}>Workers appear here as the Lead spawns them.</p>
				)}
				{members?.map(({ conversation, name, model, run }) => (
					<article
						data-ascend-member={name}
						data-folded={folded.has(conversation) ? "" : undefined}
						key={conversation}
					>
						<button
							aria-expanded={!folded.has(conversation)}
							onClick={() => {
								const next = new Set(folded);
								if (!next.delete(conversation)) next.add(conversation);
								setFolded(next);
							}}
							type="button"
						>
							<i className={pieces.runDot} data-run={run.kind} />
							<b>{name}</b>
							<small>{model?.model}</small>
							<span className={pieces.gap} />
							<small>{RUNS[run.kind]}</small>
						</button>
						{folded.has(conversation) ? null : (
							<Talk
								conversation={conversation}
								key={run.kind === "busy" ? "busy" : "rest"}
								session={session}
								writes={false}
							/>
						)}
					</article>
				))}
			</section>
			<section aria-label="The lead" className={styles.lead}>
				<MainTalk session={session} />
			</section>
		</div>
	);
}

const RUNS = { busy: "Working", failed: "Failed", stopped: "Stopped", idle: "Done" } as const;
