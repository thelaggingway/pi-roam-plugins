// The sessions with a tab, across the top; nothing at all while there are none.

import { CloseSmallIcon, usePreHold } from "@earendil-works/pi-roam/v1/web";
import { markOf, reasonOf, SessionMark } from "@earendil-works/pi-roam/v1/web/sessions";
import { prepareSession } from "../shared/sessions/ahead.ts";
import styles from "./ascend.module.css";
import { sessionSpot, shownSession } from "./route.ts";
import type { Shell } from "./shell.tsx";

export function Tabs({ shell: { triage, sessions, spot, go } }: { readonly shell: Shell }) {
	const shown = shownSession(spot);
	const preHold = usePreHold();
	const tabs = triage.tabs.flatMap((id) => sessions.rows.find((session) => session.id === id) ?? []);
	if (tabs.length === 0) return null;
	const close = (session: (typeof tabs)[number]["id"]) => triage.set({ session, tab: false });
	return (
		<nav aria-label="Tabs" className={styles.tabBar} data-ascend-tabs="">
			{tabs.map(({ id, name, row }) => (
				<div data-shown={id === shown ? "" : undefined} data-ascend-tab={id} key={id}>
					<button
						aria-current={id === shown ? "page" : undefined}
						onAuxClick={(event) => (event.button === 1 ? close(id) : undefined)}
						onClick={() => go(sessionSpot(id))}
						onPointerDown={(event) => {
							if (event.button === 0) prepareSession(preHold, id, row);
						}}
						title={name}
						type="button"
					>
						<SessionMark reason={reasonOf(row)} status={markOf(row)} />
						<span>{name}</span>
					</button>
					<button aria-label={`Close ${name}`} onClick={() => close(id)} title="Alt+W" type="button">
						<CloseSmallIcon />
					</button>
				</div>
			))}
		</nav>
	);
}
