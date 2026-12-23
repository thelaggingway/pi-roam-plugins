// The canvas: every session on one board, in islands by state or by project, each with its subagents beside it. Drag
// the board to move, an island by its name to place it; a press on a card shows its conversation beside the board.

import { Button, SegmentedControl } from "@earendil-works/elanor-react";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AddIcon, CloseIcon, ErrorLine, useAction, usePreHold } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { markOf, reasonOf, SessionMark, TimeAgo, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	memo,
	type PointerEvent as Press,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { AscendViewProps } from "../ascend/contract.web.ts";
import { isAway } from "../ascend/tree.ts";
import { useTriage } from "../ascend/use-triage.ts";
import { prepareSession } from "../shared/sessions/ahead.ts";
import pieces from "../shared/sessions/pieces.module.css";
import { type Session, usePi, useSessions } from "../shared/sessions/sessions.ts";
import { MainTalk, Talk } from "../shared/sessions/talk.tsx";
import { BoardPreference } from "./board.ts";
import styles from "./canvas.module.css";

type View = { readonly x: number; readonly y: number; readonly zoom: number };
type Island = { readonly id: string; readonly name: string; readonly sessions: readonly Session[] };
type Peeked = { readonly session: Session; readonly agent?: { readonly name: string; readonly key: ConversationKey } };

const NEAREST = 1.6;
const FARTHEST = 0.2;
/** Cards on the board; the rest are in the sidebar's list. */
const MOST = 120;
const STATES = [
	["Needs you", ["waiting", "failed"]],
	["Ready to read", ["ready"]],
	["Working", ["working"]],
	["Quiet", ["quiet"]],
] as const;

function islandsOf(
	rows: readonly Session[],
	projects: readonly { readonly id: string; readonly name: string }[],
	by: "project" | "state",
): Island[] {
	const capped = rows.slice(0, MOST);
	const made =
		by === "state"
			? STATES.map(([name, states]) => ({
					id: name,
					name,
					sessions: capped.filter(({ state }) => (states as readonly string[]).includes(state)),
				}))
			: projects.map(({ id, name }) => ({
					id,
					name,
					sessions: capped.filter(({ project }) => project === id),
				}));
	return made.filter((island) => island.sessions.length > 0);
}

export function Canvas({ openSession, prepareSession: prepare }: AscendViewProps) {
	const sessions = useSessions(usePi());
	const triage = useTriage();
	const [now] = useState(() => Date.now());
	const [kept, keep] = usePreference(BoardPreference);
	const saving = useAction();
	const frame = useRef<HTMLDivElement>(null);
	const board = useRef<HTMLDivElement>(null);
	const [view, setView] = useState<View>({ x: 32, y: 24, zoom: 1 });
	const [dragged, setDragged] = useState<{ readonly id: string; readonly x: number; readonly y: number }>();
	const [peeked, setPeeked] = useState<Peeked>();
	const { by } = kept;
	const visibleRows = useMemo(
		() =>
			sessions.rows.filter(
				(session) => !triage.btwSessionIds.has(session.id) && !isAway(session, triage.of.get(session.id), now),
			),
		[sessions.rows, triage.btwSessionIds, triage.of, now],
	);
	const islands = useMemo(() => islandsOf(visibleRows, sessions.projects, by), [visibleRows, sessions.projects, by]);
	const placeOf = (id: string) => (dragged?.id === id ? dragged : kept.moved.find(({ island }) => island === id));

	const fit = useEffectEvent(() => {
		const [outer, inner] = [frame.current, board.current];
		if (outer === null || inner === null) return;
		const around = inner.getBoundingClientRect();
		const boxes = [...inner.children].map((child) => child.getBoundingClientRect());
		if (boxes.length === 0) return;
		const { zoom } = view;
		const left = (Math.min(...boxes.map((box) => box.left)) - around.left) / zoom;
		const top = (Math.min(...boxes.map((box) => box.top)) - around.top) / zoom;
		const width = (Math.max(...boxes.map((box) => box.right)) - around.left) / zoom - left;
		const height = (Math.max(...boxes.map((box) => box.bottom)) - around.top) / zoom - top;
		const narrow = outer.clientWidth < 640;
		const minZoom = narrow ? 0.65 : FARTHEST;
		const next = Math.min(
			1,
			Math.max(
				minZoom,
				Math.min((outer.clientWidth - (narrow ? 24 : 64)) / width, (outer.clientHeight - 56) / height),
			),
		);
		setView({
			x: narrow ? 12 - left * next : Math.max(32, (outer.clientWidth - width * next) / 2) - left * next,
			y: (narrow ? 16 : 28) - top * next,
			zoom: next,
		});
	});
	const ready = islands.length > 0;
	const peeking = peeked !== undefined;
	// biome-ignore lint/correctness/useExhaustiveDependencies: another grouping, or the pane beside it, is another board to fit.
	useLayoutEffect(() => {
		if (ready) fit();
	}, [ready, by, peeking]);

	// Subagents arrive after their cards: the board is fitted again as it grows, until someone moved or zoomed it.
	const placed = useRef(false);
	useEffect(() => {
		const inner = board.current;
		if (inner === null) return;
		let frameAsked = 0;
		const observer = new ResizeObserver(() => {
			cancelAnimationFrame(frameAsked);
			if (!placed.current) frameAsked = requestAnimationFrame(() => fit());
		});
		observer.observe(inner);
		return () => {
			cancelAnimationFrame(frameAsked);
			observer.disconnect();
		};
	}, []);

	/** Zooms about the point `x`, `y` of the frame, which stays under the pointer. */
	const zoomTo = (zoom: number, x: number, y: number) => {
		placed.current = true;
		setView((now) => {
			const next = Math.min(NEAREST, Math.max(FARTHEST, zoom));
			const by = next / now.zoom;
			return { x: x - (x - now.x) * by, y: y - (y - now.y) * by, zoom: next };
		});
	};
	const step = (by: number) => {
		const box = frame.current;
		if (box === null) return;
		const anchorY = Math.min(box.clientHeight / 2, Math.max(48, view.y + 80));
		zoomTo(view.zoom * by, box.clientWidth / 2, anchorY);
	};
	const wheeled = useEffectEvent((event: WheelEvent) => {
		event.preventDefault();
		placed.current = true;
		const box = frame.current!.getBoundingClientRect();
		if (event.ctrlKey || event.metaKey)
			zoomTo(view.zoom * Math.exp(-event.deltaY / 240), event.clientX - box.left, event.clientY - box.top);
		else setView((now) => ({ ...now, x: now.x - event.deltaX, y: now.y - event.deltaY }));
	});
	useEffect(() => {
		const box = frame.current;
		const onWheel = (event: WheelEvent) => wheeled(event);
		// Not React's own: it listens passively, and the page would scroll or zoom as well.
		box?.addEventListener("wheel", onWheel, { passive: false });
		return () => box?.removeEventListener("wheel", onWheel);
	}, []);

	/** Follows one press from here to its end, `onMove` getting how far it went. */
	const follow = (event: Press<HTMLElement>, onMove: (x: number, y: number) => void, onEnd?: () => void) => {
		if (event.button !== 0) return;
		placed.current = true;
		const { currentTarget: held, pointerId, clientX, clientY } = event;
		held.setPointerCapture(pointerId);
		const moved = (next: PointerEvent) => onMove(next.clientX - clientX, next.clientY - clientY);
		const ended = () => {
			held.removeEventListener("pointermove", moved);
			held.removeEventListener("pointerup", ended);
			held.removeEventListener("pointercancel", ended);
			onEnd?.();
		};
		held.addEventListener("pointermove", moved);
		held.addEventListener("pointerup", ended);
		held.addEventListener("pointercancel", ended);
	};
	const pan = (event: Press<HTMLElement>) => {
		if ((event.target as Element).closest("button, [data-island-name]") !== null) return;
		const { x, y } = view;
		follow(event, (dx, dy) => setView((now) => ({ ...now, x: x + dx, y: y + dy })));
	};
	const drag = (event: Press<HTMLElement>, id: string) => {
		const from = placeOf(id) ?? { x: 0, y: 0 };
		let last: { id: string; x: number; y: number } | undefined;
		follow(
			event,
			(dx, dy) => {
				last = { id, x: Math.round(from.x + dx / view.zoom), y: Math.round(from.y + dy / view.zoom) };
				setDragged(last);
			},
			async () => {
				if (last === undefined) return;
				const { x, y } = last;
				const moved = [...kept.moved.filter(({ island }) => island !== id), { island: id, x, y }].slice(-200);
				await saving.overlap((ctx) => keep({ ...kept, moved }, ctx));
				setDragged(undefined);
			},
		);
	};
	return (
		<div className={styles.canvas} data-ascend-canvas={by}>
			<div className={styles.canvasFrame} onPointerDown={pan} ref={frame}>
				<div
					className={styles.board}
					ref={board}
					style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}
				>
					{islands.map((island) => {
						const place = placeOf(island.id);
						return (
							<section
								className={styles.island}
								data-island={island.id}
								key={island.id}
								style={{ translate: place === undefined ? undefined : `${place.x}px ${place.y}px` }}
							>
								<h2 data-island-name="" onPointerDown={(event) => drag(event, island.id)}>
									{island.name} <span>{island.sessions.length}</span>
								</h2>
								<div
									style={{ gridTemplateColumns: `repeat(${columnsOf(island.sessions.length)}, max-content)` }}
								>
									{island.sessions.map((session) => (
										<Card
											key={session.id}
											onPeek={setPeeked}
											peeked={peeked?.session.id === session.id ? (peeked.agent?.key ?? "main") : undefined}
											session={session}
										/>
									))}
								</div>
							</section>
						);
					})}
				</div>
				{sessions.loading || islands.length > 0 ? null : (
					<div className={styles.canvasEmpty}>
						<div className={styles.canvasEmptyCard}>
							<strong>No sessions yet</strong>
							<p>Start a session from Home to see it mapped here.</p>
						</div>
					</div>
				)}
				<div className={styles.canvasBar} onPointerDown={(event) => event.stopPropagation()}>
					<SegmentedControl.Root
						aria-label="Islands"
						density="compact"
						onValueChange={([next]) =>
							void saving.overlap((ctx) => keep({ ...kept, by: next === "project" ? "project" : "state" }, ctx))
						}
						value={[by]}
					>
						<SegmentedControl.Item value="state">By state</SegmentedControl.Item>
						<SegmentedControl.Item value="project">By project</SegmentedControl.Item>
					</SegmentedControl.Root>
					<button aria-label="Zoom out" className={pieces.icon} onClick={() => step(0.8)} type="button">
						−
					</button>
					<button
						className={pieces.menuButton}
						data-canvas-fit=""
						onClick={fit}
						title="Fit everything"
						type="button"
					>
						{Math.round(view.zoom * 100)}%
					</button>
					<button aria-label="Zoom in" className={pieces.icon} onClick={() => step(1.25)} type="button">
						<AddIcon />
					</button>
					{kept.moved.length === 0 ? null : (
						<button
							className={pieces.menuButton}
							onClick={() => void saving.overlap((ctx) => keep({ ...kept, moved: [] }, ctx))}
							type="button"
						>
							Tidy up
						</button>
					)}
				</div>
				<ErrorLine text={sessions.error ?? saving.error} />
			</div>
			{peeked === undefined ? null : (
				<aside aria-label={peeked.session.name} className={styles.peek} data-ascend-peek={peeked.session.id}>
					<header>
						<span className={pieces.names}>
							<span>{peeked.agent?.name ?? peeked.session.name}</span>
							<small>
								{peeked.agent === undefined ? peeked.session.projectName : `In ${peeked.session.name}`}
							</small>
						</span>
						<span className={pieces.gap} />
						<Button
							density="compact"
							hierarchy="secondary"
							onPointerDown={(event) => {
								if (event.button === 0) prepare?.(peeked.session.id);
							}}
							onClick={() => openSession(peeked.session.id)}
						>
							Open
						</Button>
						<button aria-label="Close" className={pieces.icon} onClick={() => setPeeked(undefined)} type="button">
							<CloseIcon />
						</button>
					</header>
					{peeked.agent === undefined ? (
						<MainTalk key={peeked.session.id} session={peeked.session.id} />
					) : (
						<Talk
							conversation={peeked.agent.key}
							key={`${peeked.session.id}:${peeked.agent.key}`}
							session={peeked.session.id}
						/>
					)}
				</aside>
			)}
		</div>
	);
}

function columnsOf(cards: number): number {
	return cards > 9 ? 3 : cards > 3 ? 2 : 1;
}

const SUBAGENTS = ["subagents"] as const;

const Card = memo(function Card({
	session,
	peeked,
	onPeek,
}: {
	readonly session: Session;
	/** Whose conversation shows beside the board: `main`, or a subagent's; `undefined`: another card's or none. */
	readonly peeked: string | undefined;
	readonly onPeek: (peeked: Peeked) => void;
}) {
	const preHold = usePreHold();
	const agent = useSessionAgent(session.id, SUBAGENTS);
	const helpers = agent.kind === "ready" ? agent.held.data.subagents.rows.toReversed() : [];
	return (
		<div className={styles.boardCard} data-ascend-card={session.id}>
			<button
				aria-pressed={peeked === "main"}
				data-state={session.state}
				onClick={() => onPeek({ session })}
				onPointerDown={(e) => {
					if (e.button === 0) prepareSession(preHold, session.id, session.row);
				}}
				type="button"
			>
				<b>{session.name}</b>
				<small>
					<SessionMark reason={reasonOf(session.row)} status={markOf(session.row)} />
					{session.projectName}
					<time>
						<TimeAgo at={session.at} />
					</time>
				</small>
			</button>
			{helpers.length === 0 ? null : (
				<ul>
					{helpers.map(({ conversation, name, run }) => (
						<li key={conversation}>
							<button
								aria-pressed={peeked === conversation}
								onPointerDown={(e) => {
									if (e.button === 0) prepareSession(preHold, session.id, session.row, conversation);
								}}
								onClick={() => onPeek({ session, agent: { name, key: conversation } })}
								type="button"
							>
								<i className={pieces.runDot} data-run={run.kind} />
								{name}
							</button>
						</li>
					))}
				</ul>
			)}
		</div>
	);
});
