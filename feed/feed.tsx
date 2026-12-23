// The feed: one session at a time, the ones that need a person first. Read it, answer it, settle it, archive it,
// or open it in full. Integrated with Ascend's per-person triage (`MyTriage`) so settling hides a session cleanly
// from For you / Working / All and moves it to Settled until it answers again.

import { Button } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	ArchiveIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	ErrorLine,
	OpenInFullIcon,
	plugin,
	TaskAltIcon,
	useCommand,
	usePageSlot,
	usePreHold,
} from "@earendil-works/pi-roam/v1/web";
import { markOf, reasonOf, SessionMark, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useMemo, useState } from "react";
import type { AscendViewProps } from "../ascend/contract.web.ts";
import { isAway } from "../ascend/tree.ts";
import { useTriage } from "../ascend/use-triage.ts";
import { prepareSession } from "../shared/sessions/ahead.ts";
import { useArchive } from "../shared/sessions/archive.ts";
import pieces from "../shared/sessions/pieces.module.css";
import { type Session, usePi, useSessions } from "../shared/sessions/sessions.ts";
import { MainTalk } from "../shared/sessions/talk.tsx";
import { NextFeedCardCommand, PrevFeedCardCommand } from "./commands.web.ts";
import { actionCueOf, type Deck, dealt, FEEDS, type FeedKey } from "./deck.ts";
import styles from "./feed.module.css";

const feedWeb = plugin("feed");
const Selection = feedWeb.pageSlot<FeedKey>("selection", { initial: "you" });
const LastCard = feedWeb.pageSlot<string | undefined>("last-card", { initial: undefined });

export function Feed({ piece, onPiece, openSession }: AscendViewProps) {
	const sessions = useSessions(usePi());
	const preHold = usePreHold();
	const triage = useTriage();
	const [feed, setFeed] = usePageSlot(Selection);
	const [lastCard, setLastCard] = usePageSlot(LastCard, feed);
	const [kept, setKept] = useState<Deck>({ feed, ids: [] });
	const [now] = useState(() => Date.now());
	const annotated = useMemo(
		() =>
			sessions.rows
				.filter((session) => !triage.btwSessionIds.has(session.id))
				.map((session) => {
					const keptTriage = triage.of.get(session.id);
					return {
						...session,
						away: isAway(session, keptTriage, now),
						unread: keptTriage?.unread === true,
					};
				}),
		[sessions.rows, triage.of, triage.btwSessionIds, now],
	);
	const deck = useMemo(() => dealt(kept, feed, annotated), [kept, feed, annotated]);
	if (deck !== kept) setKept(deck);
	const cards = useMemo(() => {
		const byId = new Map(annotated.map((session) => [session.id as string, session]));
		return deck.ids.flatMap((id) => byId.get(id) ?? []);
	}, [deck.ids, annotated]);
	const at = Math.max(
		0,
		cards.findIndex(({ id }) => id === (piece[0] ?? lastCard)),
	);
	const shown = cards[at];
	const warm = (index: number) => {
		const card = cards[index];
		if (card) prepareSession(preHold, card.id, card.row);
	};
	const show = (index: number) => {
		const next = cards[index];
		if (next !== undefined) {
			warm(index);
			setLastCard(next.id);
			onPiece([next.id], "push");
		} else onPiece([], "replace");
	};
	useCommand(NextFeedCardCommand, at < cards.length - 1 ? () => show(at + 1) : undefined);
	useCommand(PrevFeedCardCommand, at > 0 ? () => show(at - 1) : undefined);
	const activeCount = useMemo(() => annotated.filter((s) => !s.away).length, [annotated]);
	const settledCount = useMemo(() => annotated.filter((s) => s.away).length, [annotated]);
	const emptyCopy =
		feed === "you"
			? { title: "All clear", description: "Nothing needs you, and nothing is working right now." }
			: feed === "working"
				? { title: "Nothing working", description: "No agents are currently running." }
				: feed === "settled"
					? {
							title: "No settled sessions",
							description: "Settled sessions stay tucked away here until they answer again.",
						}
					: { title: "No sessions yet", description: "Start a session from Home and it will appear here." };
	return (
		<div className={styles.feed} data-ascend-feed={feed}>
			<header className={styles.feedHead} data-empty={cards.length === 0 ? "true" : undefined}>
				<div className={pieces.modes}>
					{FEEDS.map(({ key, label }) => (
						<button
							aria-pressed={key === feed}
							key={key}
							onClick={() => {
								setFeed(key);
								onPiece([], "replace");
							}}
							type="button"
						>
							{label}
						</button>
					))}
				</div>
				{cards.length === 0 ? null : (
					<>
						<span className={pieces.gap} />
						<button
							aria-label="The one before"
							className={pieces.icon}
							disabled={at === 0}
							onPointerDown={(event) => {
								if (event.button === 0) warm(at - 1);
							}}
							onClick={() => show(at - 1)}
							title="Alt+←"
							type="button"
						>
							<ChevronLeftIcon />
						</button>
						<span className={styles.count}>
							{at + 1} of {cards.length}
						</span>
						<button
							aria-label="The next one"
							className={pieces.icon}
							disabled={at === cards.length - 1}
							onPointerDown={(event) => {
								if (event.button === 0) warm(at + 1);
							}}
							onClick={() => show(at + 1)}
							title="Alt+→"
							type="button"
						>
							<ChevronRightIcon />
						</button>
					</>
				)}
			</header>
			{(sessions.error ?? triage.error) ? (
				<div className={styles.feedError}>
					<ErrorLine text={sessions.error ?? triage.error} />
				</div>
			) : null}
			{shown === undefined ? (
				sessions.loading ? null : (
					<div className={styles.feedEmpty} data-ascend-feed-empty="">
						<div className={styles.emptyCard}>
							<span aria-hidden="true" className={styles.emptyIcon}>
								<TaskAltIcon />
							</span>
							<h2 className={styles.emptyTitle}>{emptyCopy.title}</h2>
							<p className={styles.emptyDesc}>{emptyCopy.description}</p>
							{feed !== "all" && activeCount > 0 ? (
								<Button
									density="compact"
									hierarchy="secondary"
									onClick={() => {
										setFeed("all");
										onPiece([], "replace");
									}}
									type="button"
								>
									View all ({activeCount})
								</Button>
							) : feed !== "settled" && settledCount > 0 ? (
								<Button
									density="compact"
									hierarchy="secondary"
									onClick={() => {
										setFeed("settled");
										onPiece([], "replace");
									}}
									type="button"
								>
									View settled ({settledCount})
								</Button>
							) : null}
						</div>
					</div>
				)
			) : (
				<div className={styles.feedStage}>
					<button
						aria-label="Previous session"
						className={styles.sideArrow}
						data-ascend-feed-prev=""
						disabled={at === 0}
						onPointerDown={(event) => {
							if (event.button === 0) warm(at - 1);
						}}
						onClick={() => show(at - 1)}
						title="Previous session (Alt+←)"
						type="button"
					>
						<ChevronLeftIcon />
					</button>
					<Card
						away={shown.away}
						key={shown.id}
						onDone={() => show(at + 1 < cards.length ? at + 1 : at - 1)}
						onOpen={openSession}
						onToggleSettle={() => {
							triage.set(
								shown.away
									? { session: shown.id, settled: false, snoozedUntil: 0 }
									: { session: shown.id, settled: true },
							);
							show(at + 1 < cards.length ? at + 1 : at - 1);
						}}
						session={shown}
						unread={shown.unread}
					/>
					<button
						aria-label="Next session"
						className={styles.sideArrow}
						data-ascend-feed-next=""
						disabled={at === cards.length - 1}
						onPointerDown={(event) => {
							if (event.button === 0) warm(at + 1);
						}}
						onClick={() => show(at + 1)}
						title="Next session (Alt+→)"
						type="button"
					>
						<ChevronRightIcon />
					</button>
				</div>
			)}
		</div>
	);
}

function Card({
	session,
	away,
	unread,
	onOpen,
	onDone,
	onToggleSettle,
}: {
	readonly session: Session;
	readonly away: boolean;
	readonly unread: boolean;
	readonly onOpen: (session: SessionId) => void;
	readonly onDone: () => void;
	readonly onToggleSettle: () => void;
}) {
	const preHold = usePreHold();
	const { archive, action } = useArchive(session);
	const canSettle = away || (session.state !== "working" && session.state !== "waiting");
	const cue = actionCueOf(session.state, away, unread);
	const reason = reasonOf(session.row);
	return (
		<article className={styles.feedCard} data-ascend-feed-card={session.id}>
			<header>
				<span className={pieces.mark}>
					<SessionMark reason={reason} status={markOf(session.row)} />
				</span>
				<span className={pieces.names}>
					<span>{session.name}</span>
					<small>
						{session.projectName}, <TimeAgo at={session.at} />
					</small>
				</span>
				<span
					className={styles.actionCue}
					data-ascend-feed-cue={cue.tone}
					data-tone={cue.tone}
					title={reason || undefined}
				>
					{cue.label}
				</span>
				<span className={pieces.gap} />
				{canSettle ? (
					<Button
						data-ascend-feed-settle=""
						density="compact"
						hierarchy="tertiary"
						onClick={onToggleSettle}
						type="button"
					>
						<TaskAltIcon /> {away ? "Unsettle" : "Settle"}
					</Button>
				) : null}
				{archive === undefined ? null : (
					<Button
						data-ascend-feed-archive=""
						density="compact"
						hierarchy="tertiary"
						onClick={async () => {
							if (await archive()) onDone();
						}}
						pending={action.pending}
					>
						<ArchiveIcon /> Archive
					</Button>
				)}
				<Button
					density="compact"
					hierarchy="secondary"
					onPointerDown={(event) => {
						if (event.button === 0) prepareSession(preHold, session.id, session.row);
					}}
					onClick={() => onOpen(session.id)}
				>
					<OpenInFullIcon /> Open
				</Button>
			</header>
			<ErrorLine text={action.error} />
			<MainTalk session={session.id} />
		</article>
	);
}
