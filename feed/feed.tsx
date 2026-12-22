// The feed: one session at a time, the ones that need a person first. Read it, answer it, go on. The order is taken
// when the feed opens and new ones join at its end, so nothing jumps while one is being read.

import { Button } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	ArchiveIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	ErrorLine,
	OpenInFullIcon,
} from "@earendil-works/pi-roam/v1/web";
import { markOf, reasonOf, SessionMark, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useEffectEvent, useState } from "react";
import type { AscendViewProps } from "../ascend/contract.web.ts";
import { useArchive } from "../shared/sessions/archive.ts";
import pieces from "../shared/sessions/pieces.module.css";
import { type Session, usePi, useSessions } from "../shared/sessions/sessions.ts";
import { MainTalk } from "../shared/sessions/talk.tsx";
import { type Deck, dealt, FEEDS, type FeedKey } from "./deck.ts";
import styles from "./feed.module.css";

export function Feed({ piece, onPiece, openSession }: AscendViewProps) {
	const sessions = useSessions(usePi());
	const [feed, setFeed] = useState<FeedKey>("you");
	const [kept, setKept] = useState<Deck>({ feed, ids: [] });
	const deck = dealt(kept, feed, sessions.rows);
	// Kept as state in the render that found a new one: the next render deals on from it.
	if (deck !== kept) setKept(deck);
	const byId = new Map(sessions.rows.map((session) => [session.id as string, session]));
	const cards = deck.ids.flatMap((id) => byId.get(id) ?? []);
	const at = Math.max(
		0,
		cards.findIndex(({ id }) => id === piece[0]),
	);
	const shown = cards[at];
	const show = (index: number) => {
		const next = cards[index];
		if (next !== undefined) onPiece([next.id], "push");
	};
	const pressed = useEffectEvent((event: KeyboardEvent) => {
		if (!event.altKey || (event.key !== "ArrowRight" && event.key !== "ArrowLeft")) return;
		event.preventDefault();
		show(at + (event.key === "ArrowRight" ? 1 : -1));
	});
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => pressed(event);
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);
	return (
		<div className={styles.feed} data-ascend-feed={feed}>
			<header className={styles.feedHead}>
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
				<span className={pieces.gap} />
				{cards.length === 0 ? null : (
					<>
						<button
							aria-label="The one before"
							className={pieces.icon}
							disabled={at === 0}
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
							onClick={() => show(at + 1)}
							title="Alt+→"
							type="button"
						>
							<ChevronRightIcon />
						</button>
					</>
				)}
			</header>
			<ErrorLine text={sessions.error} />
			{shown === undefined ? (
				sessions.loading ? null : (
					<p className={pieces.quiet}>
						{feed === "you"
							? "Nothing needs you, and nothing works. You are done here."
							: feed === "working"
								? "No agent is working."
								: "No sessions yet."}
					</p>
				)
			) : (
				<Card
					key={shown.id}
					onArchived={() => show(at + 1 < cards.length ? at + 1 : at - 1)}
					onOpen={openSession}
					session={shown}
				/>
			)}
		</div>
	);
}

function Card({
	session,
	onOpen,
	onArchived,
}: {
	readonly session: Session;
	readonly onOpen: (session: SessionId) => void;
	readonly onArchived: () => void;
}) {
	const { archive, action } = useArchive(session);
	return (
		<article className={styles.feedCard} data-ascend-feed-card={session.id}>
			<header>
				<span className={pieces.mark}>
					<SessionMark reason={reasonOf(session.row)} status={markOf(session.row)} />
				</span>
				<span className={pieces.names}>
					<span>{session.name}</span>
					<small>
						{session.projectName}, <TimeAgo at={session.at} />
					</small>
				</span>
				<span className={pieces.gap} />
				{archive === undefined ? null : (
					<Button
						density="compact"
						hierarchy="tertiary"
						onClick={async () => {
							if (await archive()) onArchived();
						}}
						pending={action.pending}
					>
						<ArchiveIcon /> Archive
					</Button>
				)}
				<Button density="compact" hierarchy="secondary" onClick={() => onOpen(session.id)}>
					<OpenInFullIcon /> Open
				</Button>
			</header>
			<ErrorLine text={action.error} />
			<MainTalk session={session.id} />
		</article>
	);
}
