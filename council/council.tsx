// Optional multi-model Council plugin: independent read-only advisors debate before the Lead decides.

import { Button, Input } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { LocationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { AddIcon, CloseIcon, ErrorLine, useAction, useHeld, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { LocationPicker, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { AscendViewProps } from "../ascend/contract.web.ts";
import pieces from "../shared/sessions/pieces.module.css";
import { SessionRow } from "../shared/sessions/row.tsx";
import { usePi, useSessions } from "../shared/sessions/sessions.ts";
import { MainTalk, Talk } from "../shared/sessions/talk.tsx";
import styles from "../swarm/swarm.module.css";
import { type AdvisorSeat, type AdvisorToolScope, councilMessage } from "./brief.ts";
import { COUNCILS_MAX, type CouncilRun, CouncilsPreference } from "./council.ts";

type Rows = Parameters<typeof ModelPicker>[0]["models"];

export function Council({ piece, onPiece }: AscendViewProps) {
	const pi = usePi();
	const sessions = useSessions(pi);
	const open = (session: string) => onPiece([session], "push");
	const [councils] = usePreference(CouncilsPreference);
	const shown = councils.find(({ session }) => session === piece[0]);
	if (shown !== undefined) return <CouncilPage council={shown} key={shown.session} />;
	const rows = councils.flatMap((council) => {
		const session = sessions.rows.find(({ id }) => id === council.session);
		return session === undefined ? [] : [{ council, session }];
	});
	return (
		<div className={styles.scroll} data-ascend-council="">
			<div className={styles.wrap}>
				{pi === PI_WORKSPACE ? null : <NewCouncil onOpen={open} pi={pi} />}
				{rows.length === 0 ? null : (
					<section className={styles.card}>
						<h3>
							Your councils <span>{rows.length}</span>
						</h3>
						{rows.map(({ session }) => (
							<SessionRow
								end={<span className={styles.kind}>Council</span>}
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

function firstAdvisors(rows: Rows): AdvisorSeat[] {
	const offered = (rows ?? []).flatMap(({ provider, models }) =>
		models.map(({ model, reasoning }): ModelChoice => ({ provider, model, thinking: reasoning ? "medium" : "off" })),
	);
	const picked: AdvisorSeat[] = [];
	for (const [name, pattern] of [
		["deepseek", /deepseek.*flash(?!.*(ablit|value))/i],
		["qwen", /qwen(?!.*(ablit|value))/i],
		["claude", /claude.*(sonnet|haiku|opus)/i],
		["gpt", /gpt/i],
	] as const) {
		const model = offered.find((one) => pattern.test(one.model));
		if (model !== undefined && picked.length < 3) picked.push({ name, model, lens: "", toolScope: "read-only" });
	}
	for (const model of offered) {
		if (picked.length >= 2) break;
		if (!picked.some((seat) => seat.model.model === model.model))
			picked.push({ name: `advisor-${picked.length + 1}`, model, lens: "", toolScope: "read-only" });
	}
	return picked;
}

const NO_READ = [] as const;
const SEATS_MAX = 6;
const TITLE_MAX = 80;

type Sending = { readonly council: CouncilRun; readonly text: string };

function NewCouncil({ pi, onOpen }: { readonly pi: WorkspaceId; readonly onOpen: (session: string) => void }) {
	const place = useWorkspace(pi, NO_READ);
	const make = place.kind === "ready" ? place.held.can.make : undefined;
	const offered = useSessionModels(pi, "new");
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const [words, setWords] = useState("");
	const [ownSeats, setSeats] = useState<readonly AdvisorSeat[]>();
	const [ownLead, setLead] = useState<ModelChoice>();
	const [location, setLocation] = useState<LocationChoice | null>(null);
	const [sending, setSending] = useState<Sending>();
	const action = useAction();
	const seats = useMemo(() => ownSeats ?? firstAdvisors(models), [ownSeats, models]);
	const lead = ownLead ?? seats[0]?.model;
	const change = (at: number, next: Partial<AdvisorSeat>) =>
		setSeats(seats.map((seat, each) => (each === at ? { ...seat, ...next } : seat)));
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
			council: { session, title, at: Date.now() },
			text: councilMessage(said, seats),
		});
	};
	return (
		<form
			className={styles.form}
			data-ascend-new-council=""
			onSubmit={(event) => {
				event.preventDefault();
				void start();
			}}
		>
			<header>
				<h2>Ask a Council</h2>
				<span className={styles.kind}>Read-only advisors</span>
			</header>
			<p className={styles.quietLine}>
				Each advisor answers independently (read-only), challenges peers where they differ, and the Lead synthesizes
				a verdict.
			</p>
			<textarea
				aria-label="The question"
				onChange={(event) => setWords(event.currentTarget.value)}
				placeholder="What should the council weigh and decide?"
				rows={3}
				value={words}
			/>
			<fieldset>
				<legend>Advisors</legend>
				{seats.map((seat, at) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: seat order is edited in place.
					<div className={styles.seatCard} key={at}>
						<div className={styles.seat}>
							<Input
								aria-label="Advisor name"
								onChange={(event) => change(at, { name: event.currentTarget.value })}
								value={seat.name}
							/>
							<span className={styles.seatModel}>
								<ModelPicker
									models={models}
									onChange={(model) => change(at, { model })}
									value={seat.model}
									variant="ghost"
								/>
							</span>
							<Input
								aria-label="Angle"
								onChange={(event) => change(at, { lens: event.currentTarget.value })}
								placeholder="Angle (e.g. security, simplicity)"
								value={seat.lens}
							/>
							<div className={styles.seatActions}>
								<select
									aria-label={`Tools for ${seat.name}`}
									className={styles.moreBtn}
									onChange={(event) =>
										change(at, { toolScope: event.currentTarget.value as AdvisorToolScope })
									}
									value={seat.toolScope ?? "read-only"}
								>
									<option value="read-only">Read-only</option>
									<option value="chat-only">Chat only</option>
								</select>
								<button
									aria-label={`Remove ${seat.name}`}
									className={pieces.icon}
									disabled={seats.length <= 2}
									onClick={() => setSeats(seats.filter((_, each) => each !== at))}
									type="button"
								>
									<CloseIcon />
								</button>
							</div>
						</div>
					</div>
				))}
				{seats.length >= SEATS_MAX || lead === undefined ? null : (
					<button
						className={pieces.more}
						onClick={() =>
							setSeats([
								...seats,
								{ name: `advisor-${seats.length + 1}`, model: lead, lens: "", toolScope: "read-only" },
							])
						}
						type="button"
					>
						<AddIcon /> Add advisor
					</button>
				)}
			</fieldset>
			<div className={styles.foot}>
				{lead === undefined ? null : (
					<span className={styles.inline}>
						Chair <ModelPicker models={models} onChange={setLead} value={lead} variant="ghost" />
					</span>
				)}
				<span className={styles.inline}>
					Context in
					<LocationPicker look="phrase" onChange={setLocation} takes="choice" value={location} workspace={pi} />
				</span>
				<span className={pieces.gap} />
				<Button
					disabled={words.trim() === "" || lead === undefined || make === undefined}
					pending={action.pending || sending !== undefined}
					type="submit"
				>
					Ask Council
				</Button>
			</div>
			<ErrorLine text={action.error ?? (offered.kind === "failed" ? offered.error : undefined)} />
			{sending === undefined ? null : (
				<FirstMessage
					{...sending}
					onFailed={() => setSending(undefined)}
					onSent={() => onOpen(sending.council.session)}
				/>
			)}
		</form>
	);
}

function FirstMessage({
	council,
	text,
	onSent,
	onFailed,
}: Sending & { readonly onSent: () => void; readonly onFailed: () => void }) {
	const session = council.session as SessionId;
	const feed = useHeld(AgentConversation, { session, conversation: ROOT_MAIN }, NO_READ);
	const send = feed.kind === "ready" ? feed.held.can.send : undefined;
	const [councils, setCouncils] = usePreference(CouncilsPreference);
	const action = useAction();
	const begun = useRef(false);
	const go = useEffectEvent(async (submit: NonNullable<typeof send>) => {
		if (begun.current) return;
		begun.current = true;
		const result = await action.run(async (ctx) => {
			await submit.submit({ parts: [text], whenBusy: "followUp", requestId: `ascend-council-${session}` }, ctx);
			await setCouncils([council, ...councils].slice(0, COUNCILS_MAX), ctx);
		});
		if (result.kind === "done") onSent();
		else onFailed();
	});
	useEffect(() => {
		if (send !== undefined) void go(send);
	}, [send]);
	return <ErrorLine text={action.error ?? (feed.kind === "failed" ? feed.error : undefined)} />;
}

const SUBAGENTS = ["subagents"] as const;

function CouncilPage({ council }: { readonly council: CouncilRun }) {
	const session = council.session as SessionId;
	const agent = useSessionAgent(session, SUBAGENTS);
	const members = agent.kind === "ready" ? agent.held.data.subagents.rows.toReversed() : undefined;
	const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
	return (
		<div className={styles.run} data-ascend-council-run="">
			<section aria-label="Advisors" className={styles.members}>
				{agent.kind === "failed" ? <ErrorLine text={agent.error} /> : null}
				{members === undefined || members.length > 0 ? null : (
					<p className={`${pieces.quiet} ${styles.membersEmpty}`}>
						Advisors appear here once the Chair asks them.
					</p>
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
			<section aria-label="The chair" className={styles.lead}>
				<MainTalk session={session} />
			</section>
		</div>
	);
}

const RUNS = { busy: "Working", failed: "Failed", stopped: "Stopped", idle: "Done" } as const;
