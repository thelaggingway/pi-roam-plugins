// A session's way into the archive, for a reader who may move what is in its place.

import { type Action, useAction, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import type { Session } from "./sessions.ts";

const NO_READ = [] as const;

/** `session`'s way into the archive; no `archive` for a reader without Move on its place. */
export function useArchive(session: Session): {
	readonly archive: (() => Promise<boolean>) | undefined;
	readonly action: Action;
} {
	const above = useWorkspace(session.project, NO_READ);
	const move = above.kind === "ready" ? above.held.can.move : undefined;
	const action = useAction();
	return {
		action,
		archive:
			move === undefined
				? undefined
				: async () => {
						const result = await action.run((ctx) =>
							move.archiveWorkspace({ workspace: session.id, archived: true }, ctx),
						);
						return result.kind === "done";
					},
	};
}
