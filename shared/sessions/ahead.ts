// Match the coding rail's press. The list already knows the main key, even after a tree switch.
import { type SessionId, Workspace } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ROOT_MAIN, type SessionSummary } from "@earendil-works/pi-roam/v1/sessions";
import type { PreHold } from "@earendil-works/pi-roam/v1/web";
import { preHoldSessionComposer } from "@earendil-works/pi-roam/v1/web/transcript";
import type { Session } from "./sessions.ts";

const ACTIVITY = ["activity"] as const;
const NO_READ = [] as const;

export function prepareSession(
	preHold: PreHold,
	session: SessionId,
	row?: Pick<Session["row"], "summary">,
	helper?: ConversationKey,
) {
	preHold(Workspace, { workspace: session }, ACTIVITY);
	// An unlisted destination (e.g. an older Stats result) could have switched main. Let the workspace tell us.
	if (row === undefined && helper === undefined) return;
	const conversation = helper ?? (row?.summary as SessionSummary | null)?.main ?? ROOT_MAIN;
	preHold(AgentConversation, { session, conversation }, NO_READ);
	preHoldSessionComposer(preHold, session, conversation);
}
