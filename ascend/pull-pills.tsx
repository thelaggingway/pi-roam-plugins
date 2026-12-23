import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import {
	createContext,
	memo,
	type ReactNode,
	useContext,
	useEffect,
	useEffectEvent,
	useMemo,
	useRef,
	useState,
} from "react";
import type { Session } from "../shared/sessions/sessions.ts";
import styles from "./ascend.module.css";
import { dueAt } from "./pulls.ts";
import { type Pull, PullList } from "./pulls-contract.ts";

const Index = createContext<{ rows: ReadonlyMap<SessionId, Pull[]>; refresh?: (row: Pull) => void } | undefined>(
	undefined,
);
const empty = new Map<SessionId, Pull[]>();

/** One hold for the whole rail. Route changes and scrolling never replace the paged session list. */
export function PullProvider({ sessions, children }: { sessions: readonly Session[]; children: ReactNode }) {
	const hold = useHeld(PullList, {}, ["revision"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const { overlap } = useAction(held);
	const [index, setIndex] = useState(empty);
	const ids = useMemo(
		() =>
			sessions
				.map((s) => s.id)
				.sort()
				.join(","),
		[sessions],
	);
	useEffect(() => {
		if (!held || !ids) {
			setIndex(empty);
			return;
		}
		let active = true;
		async function read() {
			const rows = new Map<SessionId, Pull[]>();
			const all = ids.split(",") as SessionId[];
			for (let i = 0; i < all.length && active; i += 200) {
				const response = await overlap((ctx) => held!.plain.list({ sessions: all.slice(i, i + 200) }, ctx));
				if (response.kind !== "done") return;
				for (const row of response.value.rows) {
					const list = rows.get(row.session) ?? [];
					list.push(row);
					rows.set(row.session, list);
				}
			}
			if (active) setIndex(rows.size ? rows : empty);
		}
		void read();
		// Other readers see only canonical links. No host-wide revision is exposed to them.
		const timer = revision === -1 ? setInterval(read, 60_000) : undefined;
		return () => {
			active = false;
			clearInterval(timer);
		};
	}, [held, revision, ids, overlap]);
	const refresh = useMemo(
		() =>
			!held || revision === -1
				? undefined
				: ({ session, url }: Pull) => {
						void overlap((ctx) => held.plain.refresh({ session, url }, ctx));
					},
		[held, overlap, revision],
	);
	const value = useMemo(() => ({ rows: index, refresh }), [index, refresh]);
	return <Index.Provider value={value}>{children}</Index.Provider>;
}
export const PullPills = memo(function PullPills({ session }: { session: SessionId }) {
	const index = useContext(Index);
	const rows = index?.rows.get(session);
	if (!rows) return null;
	return (
		<span className={styles.pullPills}>
			{rows.map((row) => (
				<Pill key={row.url} row={row} refresh={index?.refresh} />
			))}
		</span>
	);
});
function Pill({ row, refresh }: { row: Pull; refresh: ((row: Pull) => void) | undefined }) {
	const ref = useRef<HTMLAnchorElement>(null);
	const due = refresh ? dueAt(row) || row.linkedAt : Infinity;
	const update = useEffectEvent(() => refresh?.(row));
	useEffect(() => {
		const element = ref.current;
		if (!element || !Number.isFinite(due)) return;
		let visible = false;
		let timer: ReturnType<typeof setTimeout>;
		function schedule() {
			clearTimeout(timer);
			if (!visible || document.hidden) return;
			timer = setTimeout(
				() => {
					update();
					// Retry if the server's bounded pool was full or the connection dropped.
					timer = setTimeout(schedule, 30_000);
				},
				Math.max(0, due - Date.now()),
			);
		}
		const observer = new IntersectionObserver(([entry]) => {
			visible = entry.isIntersecting;
			schedule();
		});
		observer.observe(element);
		document.addEventListener("visibilitychange", schedule);
		return () => {
			clearTimeout(timer);
			observer.disconnect();
			document.removeEventListener("visibilitychange", schedule);
		};
	}, [due]);
	const state = row.state === "OPEN" && row.isDraft ? "draft" : row.state.toLowerCase();
	const label = [`${row.repo}#${row.number}`, state, row.title].filter(Boolean).join(" · ");
	return (
		<a
			ref={ref}
			data-ascend-pull={state}
			href={row.url}
			title={label}
			aria-label={label}
			target="_blank"
			rel="noopener noreferrer"
		>
			#{row.number}
		</a>
	);
}
