// Amp as a stand-in with invented threads, for a Pi without a Amp key.

import { ago, none, wait } from "../shared/service/demo.server.ts";
import type { Send } from "../shared/upstream.server.ts";

type AmpMessage = {
	messageID: string;
	role: string;
	createdAt: string;
	content: { type: string; text?: string; name?: string }[];
};

export function ampDemo(): Send {
	const message = (id: string, role: string, text: string, minutes: number): AmpMessage => ({
		messageID: id,
		role,
		createdAt: ago(minutes),
		content: [{ type: "text", text }],
	});
	const threads: Record<string, { title: string; state: string; at: string; messages: AmpMessage[] }> = {
		"T-search": {
			title: "Speed up the product search",
			state: "idle",
			at: ago(4),
			messages: [
				message("m1", "user", "Search takes 900 ms at p95. Find out why.", 12),
				message(
					"m2",
					"assistant",
					"The query scans every variant row. An index on (shop_id, title) brings it to 40 ms in my test.",
					9,
				),
			],
		},
		"T-upgrade": {
			title: "Upgrade to React 19.2",
			state: "awaiting_approval",
			at: ago(50),
			messages: [
				message("m1", "user", "Upgrade React and fix what breaks.", 60),
				message("m2", "assistant", "Ready to run the codemod on 212 files. Approve?", 50),
			],
		},
	};
	const reply = async (thread: (typeof threads)[string], asked: string) => {
		thread.state = "working";
		const answer = message(`m${thread.messages.length + 1}`, "assistant", "", 0);
		await wait(1200);
		thread.messages.push(answer);
		const text = `Looking into “${asked.slice(0, 80)}”. I read the plan first, then change one file at a time and run the tests after each.`;
		for (const part of text.match(/\S+\s*\S*\s*\S*\s*\S*\s*/g) ?? []) {
			answer.content[0]!.text += part;
			await wait(350);
		}
		thread.state = "idle";
		thread.at = ago(0);
	};
	return async (request) => {
		const path = new URL(request.url).pathname.replace(/^\/api\/v2\//, "");
		if (path === "user/threads")
			return Response.json({
				threads: Object.entries(threads).map(([id, { title, state, at, messages }]) => ({
					id,
					title,
					updatedAt: at,
					agentState: { state, updatedAt: at },
					stats: { messageCount: messages.length, userMessageCount: 1 },
				})),
			});
		const [, id = "", part] = /^threads\/([\w-]+)\/(\w+)$/.exec(path) ?? [];
		const thread = Object.hasOwn(threads, id) ? threads[id] : undefined;
		if (thread === undefined) return none();
		if (part === "usage")
			return Response.json({
				threadID: id,
				usage: 1.84,
				toolUsage: 0.12,
				orbUsage: 0,
				models: [{ model: "frontier", requests: 14, inputTokens: 21_000, outputTokens: 5200 }],
			});
		if (request.method === "POST") {
			const { message: text } = (await request.json()) as { message: string };
			thread.messages.push(message(`m${thread.messages.length + 1}`, "user", text, 0));
			void reply(thread, text);
			return Response.json({ thread: { id, url: "https://demo.invalid" }, messageID: "m" }, { status: 202 });
		}
		const etag = `"${thread.messages.length}-${thread.messages.at(-1)?.content[0]?.text?.length}"`;
		if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304 });
		return Response.json({ messages: thread.messages }, { headers: { etag } });
	};
}
