import { type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { Vcs } from "@earendil-works/pi-roam/v1/vcs";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect } from "react";
import type { ContextItem, SourceProps } from "../context-hub/contract.web.ts";

type Reporter = Pick<SourceProps, "report">;
export function Revisions({ session, conversation, report }: SourceProps) {
	return session && conversation ? <Here session={session} conversation={conversation} report={report} /> : null;
}
function Here({ session, conversation, report }: Reporter & { session: SessionId; conversation: ConversationKey }) {
	const where = useConversationLocation(session, conversation);
	const at = where.kind === "ready" ? where.chosen : null;
	useEffect(() => {
		if (!at) report({ items: [], loading: where.kind === "loading", notice: "No repository location selected." });
	}, [at, where.kind, report]);
	return at ? (
		<Read
			key={JSON.stringify([session, conversation, at.machine, at.folder])}
			session={session}
			at={at}
			report={report}
		/>
	) : null;
}
const NONE = [] as const;
function Read({ session, at, report }: Reporter & { session: SessionId; at: LocationInput }) {
	const hold = useHeld(Vcs, { session }, NONE);
	const review = hold.kind === "ready" ? hold.held.plain : undefined;
	const { overlap } = useAction();
	useEffect(() => {
		if (!review) {
			report({ items: [], loading: hold.kind === "loading" });
			return;
		}
		const abort = new AbortController();
		report({ items: [], loading: true });
		void overlap(async (context) => {
			const ctx = withAbortSignal(abort.signal, context);
			const read = await review.stack({ at }, ctx);
			const items: ContextItem[] = [];
			if (read.kind === "none") return items;
			const { branch, revisions, backend } = read.stack;
			if (branch)
				items.push({
					id: `branch:${branch}`,
					label: branch,
					hint: `Current branch · ${backend}`,
					text: `Current branch: ${branch}`,
				});
			for (const r of revisions.slice(0, 40))
				items.push({
					id: r.revision,
					label: r.kind === "working" ? "Working changes" : `${r.short} · ${r.title}`,
					hint: backend,
					text: r.kind === "working" ? "Uncommitted changes in the current working tree" : `Commit: ${r.revision}`,
				});
			const working = revisions.find((r) => r.kind === "working");
			if (working && !abort.signal.aborted) {
				const changed = await review.files({ at, range: { from: working.revision, to: working.revision } }, ctx);
				for (const file of changed.files.slice(0, 80 - items.length))
					items.push({
						id: `path:${file.path}`,
						label: file.path,
						hint: `${file.status} · +${file.additions} −${file.deletions}`,
						text: `Working tree: ${JSON.stringify(file.path)} (${file.status})`,
					});
			}
			return items;
		}).then((result) => {
			if (abort.signal.aborted) return;
			report(result.kind === "done" ? { items: result.value } : { items: [], notice: "Repository not available." });
		});
		return () => abort.abort();
	}, [at, review, hold.kind, report, overlap]);
	return null;
}
