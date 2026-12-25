// Native Pi Roam Inbox request for live ACP permission and elicitation prompts.
// Declared with the public plugin request API; raised only by server code (`acp/inbox.server.ts`) with explicit
// authorized recipients (strict single owner for Antigravity). The answer is applied only after the server re-checks
// the live ACP pending prompt identity (session, ACP session id, request id, origin timestamp and prompt contents).

import {
	arr,
	bool,
	int,
	map,
	num,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { acpPlugin } from "./plugin.ts";

const TEXT_MAX = 20_000;
const SHORT_MAX = 400;
const LIST_MAX = 64;

/** One selectable option of a live ACP permission prompt. */
export const AcpInboxOption = obj({
	optionId: str({ max: SHORT_MAX }),
	name: str({ max: SHORT_MAX }),
	kind: str({ max: SHORT_MAX }),
});

/** One field of a live ACP elicitation form. */
export const AcpInboxField = obj({
	name: str({ max: SHORT_MAX }),
	label: str({ max: SHORT_MAX }),
	description: str({ max: TEXT_MAX }),
	type: oneOf("string", "boolean", "enum", "number"),
	required: bool(),
	options: arr(str({ max: SHORT_MAX }), { max: LIST_MAX }),
	allowOther: bool(),
});

/** What the Inbox shows and what the server re-checks against the live ACP prompt before applying a response. */
export const AcpApprovalInput = obj({
	session: str({ max: 200 }),
	workspace: str({ max: 200 }),
	providerId: str({ max: 200 }),
	harness: oneOf("antigravity", "mistral-vibe", "custom"),
	sessionName: str({ max: 200 }),
	kind: oneOf("permission", "elicitation"),
	acpSessionId: str({ max: 200 }),
	requestId: str({ max: 200 }),
	createdAt: int(),
	title: str({ max: TEXT_MAX }),
	description: str({ max: TEXT_MAX }),
	isInteraction: bool(),
	options: arr(AcpInboxOption, { max: LIST_MAX }),
	message: str({ max: TEXT_MAX }),
	fields: arr(AcpInboxField, { max: LIST_MAX }),
});
export type AcpApprovalInput = Static<typeof AcpApprovalInput>;

/** The operator's decision: a selected permission option, cancelled, or an elicitation accept/decline/cancel. */
export const AcpApprovalAnswer = obj({
	action: oneOf("selected", "cancelled", "accept", "decline", "cancel"),
	optionId: opt(str({ max: SHORT_MAX })),
	answer: opt(str({ max: TEXT_MAX })),
	content: opt(map(union([str({ max: TEXT_MAX }), bool(), num()]))),
});
export type AcpApprovalAnswer = Static<typeof AcpApprovalAnswer>;

const FIFTEEN_MINUTES = 15 * 60 * 1000;

/**
 * A pending ACP approval/elicitation prompt shown in each authorized operator's native Pi Roam Inbox.
 * Raised only by trusted plugin server code; never auto-approved: the person answers on their own request.
 */
export const AcpApprovalRequest = acpPlugin.request("approval", {
	version: 1,
	input: AcpApprovalInput,
	answer: AcpApprovalAnswer,
	answeredBy: { atLeast: participant },
	lasts: FIFTEEN_MINUTES,
	title: "ACP approval",
	describe: (input) =>
		input.kind === "permission"
			? input.isInteraction
				? `Agent question: ${input.title || "Untitled"} · ${input.sessionName}`
				: `Permission: ${input.title || "Untitled"} · ${input.sessionName}`
			: `Input requested: ${input.message || "ACP elicitation"} · ${input.sessionName}`,
	validateAnswer: (input, answer) => {
		if (input.kind === "permission") {
			if (answer.action !== "selected" && answer.action !== "cancelled") {
				throw new Error("Choose one of the permission options or cancel.");
			}
			if (answer.action === "selected") {
				const optionId = answer.optionId ?? "";
				if (optionId === "" || !input.options.some((option) => option.optionId === optionId)) {
					throw new Error("Choose one of the permission options.");
				}
			}
			return;
		}
		if (answer.action !== "accept" && answer.action !== "decline" && answer.action !== "cancel") {
			throw new Error("Accept, decline or cancel this input request.");
		}
	},
	waiting: "Waiting for an authorized ACP operator",
});
