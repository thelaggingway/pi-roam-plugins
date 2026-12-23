// A session as a row: where it stands, its name and place, when it was last touched.

import { usePreHold } from "@earendil-works/pi-roam/v1/web";
import { markOf, reasonOf, SessionMark, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ReactNode } from "react";
import { prepareSession } from "./ahead.ts";
import styles from "./pieces.module.css";
import type { Session } from "./sessions.ts";

export function SessionRow({
	session: { id, name, projectName, at, row, state },
	onOpen,
	end,
}: {
	readonly session: Session;
	readonly onOpen: () => void;
	readonly end?: ReactNode;
}) {
	const preHold = usePreHold();
	return (
		<button
			className={styles.session}
			data-session-row={id}
			data-state={state}
			onClick={(event) => {
				if (event.detail === 0) prepareSession(preHold, id, row);
				onOpen();
			}}
			onPointerDown={(event) => {
				if (event.button === 0) prepareSession(preHold, id, row);
			}}
			type="button"
		>
			<span className={styles.mark}>
				<SessionMark reason={reasonOf(row)} status={markOf(row)} />
			</span>
			<span className={styles.names}>
				<span>{name}</span>
				<small>{projectName}</small>
			</span>
			{end}
			<time>
				<TimeAgo at={at} />
			</time>
		</button>
	);
}
