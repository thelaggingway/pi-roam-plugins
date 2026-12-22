// Teams: several models on one thing. A council answers a question, its advisors reading and challenging each other
// before the lead decides; a swarm does a job, the lead handing parts to workers and checking them. Both are ordinary
// Pi sessions with subagents (`brief.ts`), so they are in every list, and can be written to like any other.

import { Button, Input, SegmentedControl } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { LocationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { AddIcon, CloseIcon, ErrorLine, useAction, useHeld, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { LocationPicker, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { AscendViewProps } from "../ascend/contract.web.ts";
import pieces from "../shared/sessions/pieces.module.css";
import { SessionRow } from "../shared/sessions/row.tsx";
import { usePi, useSessions } from "../shared/sessions/sessions.ts";
import { MainTalk, Talk } from "../shared/sessions/talk.tsx";
import { councilMessage, type Seat, swarmMessage } from "./brief.ts";
import { TEAMS_MAX, type Team, TeamsPreference } from "./team.ts";
import styles from "./teams.module.css";

type Kind = Team["kind"];
type Rows = Parameters<typeof ModelPicker>[0]["models"];

export function Teams({ piece, onPiece }: AscendViewProps) {
	const pi = usePi();
	const sessions = useSessions(pi);
	const open = (session: string) => onPiece([session], "push");
	const [teams] = usePreference(TeamsPreference);
	const shown = teams.find(({ session }) => session === piece[0]);
	if (shown !== undefined) return <TeamPage key={shown.session} team={shown} />;
	const rows = teams.flatMap((team) => {
		const session = sessions.rows.find(({ id }) => id === team.session);
		return session === undefined ? [] : [{ team, session }];
	});
	return (
		<div className={styles.scroll} data-ascend-teams="">
			<div className={styles.teams}>
				{pi === PI_WORKSPACE ? null : <NewTeam onOpen={open} pi={pi} />}
				{rows.length === 0 ? null : (
					<section className={styles.card}>
						<h3>
							Your teams <span>{rows.length}</span>
						</h3>
						{rows.map(({ team, session }) => (
							<SessionRow
								end={<span className={styles.kind}>{team.kind === "council" ? "Council" : "Swarm"}</span>}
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

/** The first team of someone who picked none: three models of different makers, as far as the Pi offers them. */
function firstSeats(rows: Rows): Seat[] {
	const offered = (rows ?? []).flatMap(({ provider, models }) =>
		models.map(({ model }): ModelChoice => ({ provider, model, thinking: "low" })),
	);
	const picked: Seat[] = [];
	for (const [name, pattern] of [
		["deepseek", /deepseek.*flash(?!.*(ablit|value))/i],
		["qwen", /qwen(?!.*(ablit|value))/i],
		["glm", /glm.*flash/i],
		["claude", /claude.*(sonnet|haiku)/i],
		["gpt", /gpt/i],
	] as const) {
		const model = offered.find((one) => pattern.test(one.model));
		if (model !== undefined && picked.length < 3) picked.push({ name, model, lens: "" });
	}
	for (const model of offered) {
		if (picked.length >= 2) break;
		if (!picked.some((seat) => seat.model.model === model.model))
			picked.push({ name: `advisor-${picked.length + 1}`, model, lens: "" });
	}
	return picked;
}

const NO_READ = [] as const;
const SEATS_MAX = 6;
const TITLE_MAX = 80;

/** A session made, its first message on the way. */
type Sending = { readonly team: Team; readonly text: string };

function NewTeam({ pi, onOpen }: { readonly pi: WorkspaceId; readonly onOpen: (session: string) => void }) {
	const place = useWorkspace(pi, NO_READ);
	const make = place.kind === "ready" ? place.held.can.make : undefined;
	const offered = useSessionModels(pi, "new");
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const [kind, setKind] = useState<Kind>("council");
	const [words, setWords] = useState("");
	const [ownSeats, setSeats] = useState<readonly Seat[]>();
	const [ownLead, setLead] = useState<ModelChoice>();
	const [location, setLocation] = useState<LocationChoice | null>(null);
	const [atOnce, setAtOnce] = useState(3);
	const [planFirst, setPlanFirst] = useState(true);
	const [sending, setSending] = useState<Sending>();
	const action = useAction();
	const seats = ownSeats ?? firstSeats(models);
	const lead = ownLead ?? seats[0]?.model;
	const change = (at: number, next: Partial<Seat>) =>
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
			team: { session, kind, title, at: Date.now() },
			text: kind === "council" ? councilMessage(said, seats) : swarmMessage(said, seats, { atOnce, planFirst }),
		});
	};
	const council = kind === "council";
	return (
		<form
			className={styles.newTeam}
			data-ascend-new-team={kind}
			onSubmit={(event) => {
				event.preventDefault();
				void start();
			}}
		>
			<header>
				<h2>Put several models on it</h2>
				<SegmentedControl.Root
					aria-label="Kind"
					density="compact"
					onValueChange={([next]) => setKind(next === "swarm" ? "swarm" : "council")}
					value={[kind]}
				>
					<SegmentedControl.Item value="council">Council</SegmentedControl.Item>
					<SegmentedControl.Item value="swarm">Swarm</SegmentedControl.Item>
				</SegmentedControl.Root>
			</header>
			<p className={styles.quietLine}>
				{council
					? "Each advisor answers on its own, then they challenge each other. The lead weighs it and decides."
					: "The lead splits the job, hands the parts to workers that run side by side, and checks what they did."}
			</p>
			<textarea
				aria-label={council ? "The question" : "The job"}
				onChange={(event) => setWords(event.currentTarget.value)}
				placeholder={council ? "What should they decide?" : "What should get done?"}
				rows={3}
				value={words}
			/>
			<fieldset>
				<legend>{council ? "Advisors" : "Workers"}</legend>
				{seats.map((seat, at) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a seat is its place; its name is being typed.
					<div className={styles.seat} key={at}>
						<Input
							aria-label="Name"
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
							aria-label={council ? "Its angle" : "What it is for"}
							onChange={(event) => change(at, { lens: event.currentTarget.value })}
							placeholder={council ? "Its angle, if any" : "What it is for, if anything"}
							value={seat.lens}
						/>
						<button
							aria-label={`Remove ${seat.name}`}
							className={pieces.icon}
							disabled={seats.length <= (council ? 2 : 1)}
							onClick={() => setSeats(seats.filter((_, each) => each !== at))}
							type="button"
						>
							<CloseIcon />
						</button>
					</div>
				))}
				{seats.length >= SEATS_MAX || lead === undefined ? null : (
					<button
						className={pieces.more}
						onClick={() => setSeats([...seats, { name: council ? "advisor" : "worker", model: lead, lens: "" }])}
						type="button"
					>
						<AddIcon /> Add {council ? "an advisor" : "a worker"}
					</button>
				)}
			</fieldset>
			<div className={styles.teamFoot}>
				{lead === undefined ? null : (
					<span className={styles.inline}>
						Lead <ModelPicker models={models} onChange={setLead} value={lead} variant="ghost" />
					</span>
				)}
				<span className={styles.inline}>
					Works in
					<LocationPicker look="phrase" onChange={setLocation} takes="choice" value={location} workspace={pi} />
				</span>
				{council ? null : (
					<>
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
							Show me the plan first
						</label>
					</>
				)}
				<span className={pieces.gap} />
				<Button
					disabled={words.trim() === "" || lead === undefined || make === undefined}
					pending={action.pending || sending !== undefined}
					type="submit"
				>
					{council ? "Ask the council" : "Start the swarm"}
				</Button>
			</div>
			<ErrorLine text={action.error ?? (offered.kind === "failed" ? offered.error : undefined)} />
			{sending === undefined ? null : <FirstMessage {...sending} onSent={() => onOpen(sending.team.session)} />}
		</form>
	);
}

/** Sends a new team's first message once its session's agent answers, notes the team, then opens it. */
function FirstMessage({ team, text, onSent }: Sending & { readonly onSent: () => void }) {
	const session = team.session as SessionId;
	const feed = useHeld(AgentConversation, { session, conversation: ROOT_MAIN }, NO_READ);
	const send = feed.kind === "ready" ? feed.held.can.send : undefined;
	const [teams, setTeams] = usePreference(TeamsPreference);
	const action = useAction();
	const begun = useRef(false);
	const go = useEffectEvent(async (submit: NonNullable<typeof send>) => {
		if (begun.current) return;
		begun.current = true;
		const result = await action.run(async (ctx) => {
			// The session's id is the message's: sent twice, the agent gets it once.
			await submit.submit({ parts: [text], whenBusy: "followUp", requestId: `ascend-team-${session}` }, ctx);
			await setTeams([team, ...teams].slice(0, TEAMS_MAX), ctx);
		});
		if (result.kind === "done") onSent();
	});
	useEffect(() => {
		if (send !== undefined) void go(send);
	}, [send]);
	return <ErrorLine text={action.error ?? (feed.kind === "failed" ? feed.error : undefined)} />;
}

const SUBAGENTS = ["subagents"] as const;

/** One team: its members beside each other, the lead's conversation with the composer. */
function TeamPage({ team }: { readonly team: Team }) {
	const session = team.session as SessionId;
	const agent = useSessionAgent(session, SUBAGENTS);
	const members = agent.kind === "ready" ? agent.held.data.subagents.rows.toReversed() : undefined;
	const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
	return (
		<div className={styles.team} data-ascend-team={team.kind}>
			<section aria-label={team.kind === "council" ? "Advisors" : "Workers"} className={styles.members}>
				{agent.kind === "failed" ? <ErrorLine text={agent.error} /> : null}
				{members === undefined || members.length > 0 ? null : (
					<p className={`${pieces.quiet} ${styles.membersEmpty}`}>
						{team.kind === "council"
							? "The advisors appear here once the lead has asked them."
							: "Workers appear here once the lead has started them."}
					</p>
				)}
				{members?.map(({ conversation, name, model, run }) => (
					<article
						data-folded={folded.has(conversation) ? "" : undefined}
						data-ascend-member={name}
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
							// Drawn anew as it starts and ends: a pane opens at its newest answer.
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
