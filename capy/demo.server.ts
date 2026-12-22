// Capy as a stand-in with invented threads, for a Pi without a Capy key.

import { ago, type Frame, none, streamed, wait } from "../shared/service/demo.server.ts";
import type { Send } from "../shared/upstream.server.ts";

type CapyMessage = {
	id: string;
	source: "user" | "assistant" | "tool";
	text: string;
	tool?: string;
	callId?: string;
	createdAt: string;
};

export function capyDemo(): Send {
	const thread = (id: string, title: string, status: string, minutes: number, more: object = {}) => ({
		id,
		title,
		status,
		projectId: "p1",
		archived: false,
		updatedAt: ago(minutes),
		lastActivityAt: ago(minutes),
		needsYou: false,
		usage: { totalCredits: minutes / 7 },
		...more,
	});
	const threads = [
		thread("jam_api", "Rate limit the public API", "working", 1),
		thread("jam_flaky", "Fix the flaky checkout test", "waiting", 14, {
			needsYou: true,
			ask: { key: "a1", kind: "conversation", text: "Retry the payment stub, or mock the clock?" },
		}),
		thread("jam_env", "Move CI to Node 26", "waiting", 42, {
			needsYou: true,
			ask: { key: "a2", kind: "environment", text: "NPM_TOKEN is missing from the project's environment." },
		}),
		thread("jam_docs", "Document the webhook retries", "idle", 200),
		thread("jam_types", "Turn on strict mode in web/", "idle", 900),
	];
	const filed: Readonly<Record<string, readonly string[]>> = {
		f_pinned: ["jam_api"],
		f_platform: ["jam_env", "jam_types"],
		f_checkout: ["jam_flaky", "jam_docs"],
	};
	const captain = {
		...thread("jam_captain", "Release captain", "idle", 3),
		name: "Release captain",
		description: "Keeps the release train moving",
		crewCount: 3,
	};
	const said: CapyMessage[] = [
		{ id: "e1", source: "user", text: "What is left before we cut 4.2?", createdAt: ago(9) },
		{
			id: "e2",
			source: "assistant",
			text: "Two threads block it: the flaky checkout test waits on you, and CI on Node 26 needs NPM_TOKEN.",
			createdAt: ago(8),
		},
	];
	/** The replies under way, told to every open stream. */
	const listeners = new Set<(frame: Frame) => void>();
	const tell = (frame: Frame) => {
		for (const listener of listeners) listener(frame);
	};
	const answer = async (asked: string) => {
		const callId = `call_${said.length}`;
		tell({ event: "status", data: { threadId: captain.id, status: "working" } });
		tell({ event: "tool_call", data: { callId: `t_${callId}`, name: "crew", text: "Reading the crew's threads" } });
		await wait(500);
		const text = `On it: “${asked.slice(0, 80)}”. I asked the crew to report back, and I will flag anything that needs you.`;
		for (const word of text.match(/\S+\s*/g) ?? []) {
			tell({ event: "assistant", data: { callId, text: word } });
			await wait(45);
		}
		const message: CapyMessage = { id: `e${said.length + 1}`, source: "assistant", callId, text, createdAt: ago(0) };
		said.push(message);
		tell({ event: "transcript", id: message.id, data: message });
		tell({ event: "status", data: { threadId: captain.id, status: "idle" } });
	};
	return async (request) => {
		const url = new URL(request.url);
		const path = url.pathname.replace(/^\/api\/v1\//, "");
		if (request.method === "POST") {
			if (path !== "threads/jam_captain/message") return none();
			const { text } = (await request.json()) as { text: string };
			const message: CapyMessage = { id: `e${said.length + 1}`, source: "user", text, createdAt: ago(0) };
			said.push(message);
			tell({ event: "transcript", id: message.id, data: message });
			void answer(text);
			return Response.json({ id: message.id, deduped: false });
		}
		const folder = /^folders\/(\w+)\/threads$/.exec(path)?.[1];
		if (folder !== undefined)
			return Response.json({ items: threads.filter(({ id }) => filed[folder]?.includes(id)), cursor: null });
		switch (path) {
			case "projects":
				return Response.json({ items: [{ id: "p1", name: "storefront" }] });
			case "folders":
				return Response.json({
					items: [
						{ id: "f_pinned", name: "Pinned", kind: "pinned", visibility: "private" },
						{ id: "f_platform", name: "Platform", kind: "custom", visibility: "shared" },
						{ id: "f_checkout", name: "Checkout", kind: "custom", visibility: "shared" },
					],
				});
			case "threads":
				return Response.json({ items: threads, cursor: null });
			case "captains":
				return Response.json({ items: [captain], cursor: null });
			case "threads/jam_captain/messages":
				return Response.json({ items: said, cursor: null, beforeCursor: null });
			case "usage/balance":
				return Response.json({
					currency: "USD",
					grantedDollars: 200,
					usedDollars: 74.2,
					remainingDollars: 125.8,
					unlimited: false,
				});
			case "usage":
				return Response.json({
					from: ago(30 * 1440),
					to: ago(0),
					totals: {
						llmDollars: 61.4,
						imageDollars: 0.6,
						vmDollars: 12.2,
						totalDollars: 74.2,
						billedDollars: 74.2,
					},
					tokens: {
						inputTokens: 8_400_000,
						outputTokens: 910_000,
						cacheReadTokens: 61_000_000,
						cacheWriteTokens: 2_100_000,
					},
					models: [
						{ model: "a", label: "Frontier model", dollars: 48.1 },
						{ model: "b", label: "Fast model", dollars: 13.3 },
					],
				});
			case "threads/jam_captain/stream":
				return streamed(async function* (signal) {
					const waiting: Frame[] = [{ event: "status", data: { threadId: captain.id, status: "idle" } }];
					let wake: (() => void) | undefined;
					const listener = (frame: Frame) => {
						waiting.push(frame);
						wake?.();
					};
					listeners.add(listener);
					try {
						while (!signal.aborted) {
							const next = waiting.shift();
							if (next !== undefined) {
								yield next;
								continue;
							}
							await Promise.race([
								new Promise<void>((resolve) => {
									wake = resolve;
								}),
								wait(5000).then(() => waiting.push({ event: "heartbeat", data: {} })),
							]);
						}
					} finally {
						listeners.delete(listener);
					}
				});
			default:
				return none();
		}
	};
}
