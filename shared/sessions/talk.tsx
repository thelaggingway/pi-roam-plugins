// One conversation as a pane: its transcript over its composer, for the feed, the canvas and the teams.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { ErrorLine, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	AttachDrop,
	type Quote,
	SessionComposer,
	type SessionComposerHandle,
	Transcript,
	TranscriptDock,
	useMarkRead,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useRef } from "react";
import styles from "./pieces.module.css";

const NO_READ = [] as const;

/** Conversation `conversation` of `session`; without `writes`, only to read. */
export function Talk({
	session,
	conversation,
	writes = true,
	onShown,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly writes?: boolean;
	readonly onShown?: Parameters<typeof Transcript>[0]["onShown"];
}) {
	const feed = useHeld(AgentConversation, { session, conversation }, NO_READ);
	const may = writes && feed.kind === "ready" && feed.held.can.send !== undefined;
	const composer = useRef<SessionComposerHandle>(null);
	const quote = useCallback((quoted: Quote) => composer.current?.quote(quoted), []);
	const pickModel = useCallback(() => composer.current?.pickModel(), []);
	return (
		<AttachDrop to={composer}>
			<div className={styles.talk} data-session-talk={conversation}>
				<Transcript
					conversation={conversation}
					onPickModel={may ? pickModel : undefined}
					onQuote={may ? quote : undefined}
					onShown={onShown}
					session={session}
				/>
				{may ? (
					<TranscriptDock>
						<SessionComposer conversation={conversation} key={conversation} ref={composer} session={session} />
					</TranscriptDock>
				) : null}
			</div>
		</AttachDrop>
	);
}

/** `session`'s main conversation; what it shows counts as read. */
export function MainTalk({ session }: { readonly session: SessionId }) {
	const main = useMainConversation(session);
	const read = useMarkRead(session);
	if (main.kind === "failed") return <ErrorLine text={main.error} />;
	if (main.kind !== "ready") return null;
	return (
		<>
			<ErrorLine text={read.error} />
			<Talk conversation={main.main} onShown={read.onShown} session={session} />
		</>
	);
}
