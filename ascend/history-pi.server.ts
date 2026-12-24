import { type Ctx, forbidden, type PiRoamPrincipal, type SessionId, Workspace } from "@earendil-works/pi-roam/v1";
import { inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, type EntriesQuery, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { labelSampler } from "../shared/label-context.ts";
import { seedTitle } from "./smart-policy.ts";

type Root = Ctx<PiRoamPrincipal>;
// EntriesPage carries Durable entries as unknown. Only inspect the fields needed for plain text.
type Part = { type: string; text?: string };
type Entry = {
	id: number;
	kind: string;
	data?: unknown;
	model?: readonly { role: string; stopReason?: string; content: string | readonly Part[] }[];
};
function clip(text: string, n: number) {
	return text.slice(0, n).replace(/[\uD800-\uDBFF]$/u, "");
}

/** Server only. Caller verifies sole ownership and session access before passing the owner's person root. */
export async function readPi(root: Root, id: string) {
	if (root.principal?.kind !== "person") throw forbidden("Person required");
	const session = id as SessionId;
	const ws = await root.get(Workspace, { workspace: session });
	try {
		const conv = await root.get(AgentConversation, { session, conversation: ROOT_MAIN });
		try {
			if (!conv.entries) throw forbidden("Cannot read transcript");
			let sample = labelSampler(),
				answerId = 0;
			let completed = "",
				turns = 0,
				last = 0,
				seed = "",
				request = "",
				reply = "";
			// Scan once without retaining previous pages, even for sessions longer than the export limit.
			for (;;) {
				const page = await conv.entries(
					{ order: "ascending", limit: 100, minEntry: (last + 1) as NonNullable<EntriesQuery["minEntry"]> },
					root,
				);
				for (const entry of page.items as readonly Entry[]) {
					if (!Number.isSafeInteger(entry.id) || entry.id <= last) throw new Error("Invalid transcript order");
					last = entry.id;
					const author = inputAuthor(entry);
					if (author?.kind === "person") {
						if (request && reply) completed = `Request: ${clip(request, 1180)}\nReply: ${clip(reply, 800)}`;
						if (author.person !== root.principal.person) {
							completed = "";
							sample = labelSampler();
							answerId = 0;
						}
						const msg = entry.model?.[0];
						const part =
							msg?.role === "user" && typeof msg.content !== "string"
								? saidParts(msg.content, entry)[0]
								: undefined;
						request =
							author.person === root.principal.person && part?.type === "text" ? (part.text?.trim() ?? "") : "";
						reply = "";
						if (turns++ === 0) seed = seedTitle(request);
					} else if (entry.kind === "pi.assistant" && request && !reply) {
						const msg = entry.model?.find((m) => m.role === "assistant");
						if (msg?.stopReason !== "stop") continue;
						const content = msg.content;
						if (typeof content !== "string" && content.some((p) => p.type === "toolCall")) continue;
						reply = (
							typeof content === "string"
								? content
								: content
										.filter((p) => p.type === "text")
										.map((p) => p.text)
										.join(" ")
						).trim();
						if (reply) {
							sample.add(request, reply);
							answerId = entry.id;
						}
					}
				}
				if (!page.more) break;
				if (!page.items.length) throw new Error("Incomplete transcript");
			}
			const info = ws.info.value;
			if (!info.present) throw forbidden("Session unavailable");
			const excerpt = request && reply ? `Request: ${clip(request, 1180)}\nReply: ${clip(reply, 800)}` : completed;
			return {
				name: info.name,
				seed,
				excerpt,
				answerId,
				labelContext: sample.render(info.name),
				revision: String(last),
				turns,
			};
		} finally {
			conv.release();
		}
	} finally {
		ws.release();
	}
}

export async function renamePi(root: Root, id: string, expectedName: string, newName: string) {
	if (root.principal?.kind !== "person") throw forbidden("Person required");
	const ws = await root.get(Workspace, { workspace: id as SessionId });
	try {
		const info = ws.info.value;
		if (!info.present || info.name !== expectedName || !ws.setName) return false;
		await ws.setName({ name: newName }, root);
		return true;
	} finally {
		ws.release();
	}
}
