// The sessions (Pi and ACP) with a tab, across the top; nothing at all while there are none.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { CloseSmallIcon, SmartToyIcon, usePreHold } from "@earendil-works/pi-roam/v1/web";
import { markOf, reasonOf, SessionMark } from "@earendil-works/pi-roam/v1/web/sessions";
import { prepareSession } from "../shared/sessions/ahead.ts";
import styles from "./ascend.module.css";
import { acpSpot, sessionSpot, shownAcp, shownSession } from "./route.ts";
import type { Shell } from "./shell.tsx";

export function Tabs({ shell: { triage, sessionById, acpSessions, pi, spot, go } }: { readonly shell: Shell }) {
	const shownPi = shownSession(spot);
	const shownAcpTab = shownAcp(spot, pi);
	const preHold = usePreHold();
	const acpById = new Map<string, (typeof acpSessions)[number]>(acpSessions.map((item) => [item.id, item]));
	type TabEntry =
		| {
				readonly kind: "pi";
				readonly id: SessionId;
				readonly session: NonNullable<ReturnType<typeof sessionById.get>>;
		  }
		| { readonly kind: "acp"; readonly id: SessionId; readonly item: (typeof acpSessions)[number] };
	const tabs: TabEntry[] = [];
	for (const id of triage.tabs) {
		const piSession = sessionById.get(id);
		if (piSession !== undefined) {
			tabs.push({ kind: "pi", id, session: piSession });
			continue;
		}
		const acpItem = acpById.get(id);
		if (acpItem !== undefined) tabs.push({ kind: "acp", id, item: acpItem });
	}
	if (tabs.length === 0) return null;
	const close = (session: SessionId) => triage.set({ session, tab: false });
	return (
		<nav aria-label="Tabs" className={styles.tabBar} data-ascend-tabs="">
			{tabs.map((entry) => {
				if (entry.kind === "pi") {
					const { id, name, row } = entry.session;
					const isShown = id === shownPi;
					return (
						<div data-shown={isShown ? "" : undefined} data-ascend-tab={id} key={id}>
							<button
								aria-current={isShown ? "page" : undefined}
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
					);
				}
				const { item, id } = entry;
				const isShown = shownAcpTab?.thing === item.id;
				return (
					<div data-shown={isShown ? "" : undefined} data-ascend-tab={id} key={id}>
						<button
							aria-current={isShown ? "page" : undefined}
							onAuxClick={(event) => (event.button === 1 ? close(id) : undefined)}
							onClick={() => go(acpSpot(item.id, item.workspace))}
							title={item.name}
							type="button"
						>
							<SmartToyIcon />
							<span>{item.name}</span>
						</button>
						<button aria-label={`Close ${item.name}`} onClick={() => close(id)} title="Alt+W" type="button">
							<CloseSmallIcon />
						</button>
					</div>
				);
			})}
		</nav>
	);
}
