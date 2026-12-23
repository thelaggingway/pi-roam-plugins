// The stats on a session's worker: Durable's hooks report each provider response, its tool round and, while it streams,
// its first token. Forks inherit entries, not hook calls, so inherited history is never recorded twice.
//
// A hook never waits for the server: reports queue here, are sent in order, and keep the worker alive until they landed.
// Time to first token is what an observer of the conversation sees: Durable commits streamed progress in steps, so it is
// late by up to one step.

import { type Context, contribute, defineFacet, epochNow, epochOf, reportError } from "@earendil-works/pi-roam/v1";
import {
	type AssistantMessage,
	type ConversationId,
	defineExtension,
	GenerationTask,
	hook,
	LiveDoc,
	type LiveState,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	HarnessSettings,
	type RunSettings,
	SessionHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	CompactionDefaults,
	type LiveResponse,
	type ResponseRow,
	StatsRecorder,
	type ToolSpanInput,
	UNKNOWN,
} from "./contract.ts";
import { covered } from "./figures.ts";
import { statsPlugin } from "./plugin.ts";

/** How often the request under way is told to the server at most. */
const LIVE_EVERY_MS = 400;
/** pi's own estimate of characters per token. */
const CHARS_PER_TOKEN = 3.5;
/** Reports kept while the server can't be reached; past it the oldest go. */
const QUEUE_MAX = 500;

/** One request under way. */
type Request = {
	readonly startedAt: number;
	readonly turn: string;
	ttftMs: number;
	liveAt: number;
	detach: (() => void) | undefined;
	ended: boolean;
};

/** One conversation: the turn under way, its request, and the last response recorded (its tool round's). */
type Followed = { turn: string | undefined; request: Request | undefined; last: string | undefined };

export default defineFacet((host) => {
	contribute(host, statsPlugin.id("recorder"), (self) => {
		const runtime = self.registry(WorkerRuntime);
		const harness = self.registry(SessionHarness);
		const session = runtime.value.session;
		const recorder = self.get(StatsRecorder, { session });
		const busy = self.writable(0);
		self.contribute(WorkerBusy, busy);

		const queue: ((ctx: Context) => Promise<unknown>)[] = [];
		let live: { readonly live: LiveResponse | null } | undefined;
		let wake: (() => void) | undefined;
		const send = (report: (ctx: Context) => Promise<unknown>) => {
			queue.push(report);
			if (queue.length > QUEUE_MAX) queue.shift();
			busy.set(queue.length);
			wake?.();
		};
		const tellLive = (next: LiveResponse | null) => {
			live = { live: next };
			wake?.();
		};
		self.onLive(async (ctx) => {
			ctx.abortSignal?.addEventListener("abort", () => wake?.(), { once: true });
			let failures = 0;
			for (;;) {
				if (stopped(ctx)) return;
				const report = queue[0];
				const now = live;
				if (report === undefined && now === undefined) {
					await new Promise<void>((resolve) => {
						wake = resolve;
					});
					wake = undefined;
					continue;
				}
				live = undefined;
				try {
					if (report !== undefined) {
						await report(ctx);
						queue.shift();
						busy.set(queue.length);
					}
					// A live value only matters now: never kept or tried again.
					if (now !== undefined) await recorder.live(now, ctx);
					failures = 0;
				} catch (error) {
					if (stopped(ctx)) return;
					failures += 1;
					if (failures === 1) reportError("stats: a report did not land", error, ctx);
					// Refused five times: it will be refused again, and must not hold up the ones after it.
					if (failures >= 5 && report !== undefined && queue[0] === report) {
						queue.shift();
						busy.set(queue.length);
						failures = 0;
					}
					await new Promise((resolve) => setTimeout(resolve, Math.min(500 * 2 ** failures, 10_000)));
				}
			}
		});

		const conversations = new Map<ConversationId, Followed>();
		const followed = (id: ConversationId): Followed => {
			let known = conversations.get(id);
			if (known === undefined) {
				known = { turn: undefined, request: undefined, last: undefined };
				conversations.set(id, known);
			}
			return known;
		};
		const end = (request: Request | undefined) => {
			if (request === undefined) return;
			request.ended = true;
			request.detach?.();
			request.detach = undefined;
		};

		/** Follows the partial message of `request` for its first token and its size. */
		const follow = (id: ConversationId, request: Request, context: Context) => {
			const open = harness.value;
			if (open === undefined || open.closing) return;
			const seen = (state: Readonly<LiveState> | undefined) => {
				const message = state?.generation?.message;
				if (request.ended || message === undefined || message.timestamp < request.startedAt - 50) return;
				const chars = charsOf(message);
				if (chars === 0) return;
				const now = Date.now();
				if (request.ttftMs === UNKNOWN)
					request.ttftMs = Math.max(0, now - (message.timestamp || request.startedAt));
				if (now - request.liveAt < LIVE_EVERY_MS) return;
				request.liveAt = now;
				tellLive({
					conversation: String(id),
					model: message.model,
					startedAt: epochOf(request.startedAt),
					ttftMs: request.ttftMs,
					elapsedMs: now - request.startedAt,
					approxTokens: Math.round(chars / CHARS_PER_TOKEN),
				});
			};
			const docOf = (docs: Readonly<Record<string, unknown>>) =>
				// The view's documents are JSON by kind; this one's shape is Durable's own.
				docs[LiveDoc.definition.kind] as Readonly<LiveState> | undefined;
			open.durable
				.observeConversation(
					id,
					{
						advance: (call) => {
							if (call.kind === "value") seen(docOf(call.value.docs));
						},
						end: () => {},
					},
					context,
					{ min: 1, max: 2 },
				)
				.then(
					(watched) => {
						if (request.ended) return watched.detach();
						request.detach = () => watched.detach();
						seen(docOf(watched.value.docs));
					},
					(error: unknown) => {
						if (!open.closing && !request.ended)
							reportError("stats: could not follow a response", error, context);
					},
				);
		};

		const hooks = hook(GenerationTask, {
			beforeRequest: (_request, api, context) => {
				const of = followed(api.conversationId);
				end(of.request);
				const startedAt = Date.now();
				of.turn ??= `${api.conversationId}:${startedAt}`;
				const request: Request = {
					startedAt,
					turn: of.turn,
					ttftMs: UNKNOWN,
					liveAt: 0,
					detach: undefined,
					ended: false,
				};
				of.request = request;
				tellLive({
					conversation: String(api.conversationId),
					model: "",
					startedAt: epochOf(startedAt),
					ttftMs: UNKNOWN,
					elapsedMs: 0,
					approxTokens: 0,
				});
				follow(api.conversationId, request, context);
				return undefined;
			},
			afterResponse: async (message, api, context) => {
				const of = followed(api.conversationId);
				const request = of.request;
				end(request);
				of.request = undefined;
				tellLive(null);
				const { usage } = message;
				// An aborted or refused request that reported nothing spent nothing: no response to count.
				if (usage.totalTokens === 0 && usage.output === 0 && usage.cost.total === 0) return;
				// The agent names the model provider thing; the message only the kind of endpoint that answered.
				const chosen = (await api.agent(context)).model;
				const provider = chosen?.provider ?? message.provider;
				const known = api.models.getModel(provider, chosen?.modelId ?? message.model);
				const durationMs = Math.round(message.durationMs ?? 0);
				const ttftMs = request?.ttftMs ?? UNKNOWN;
				const row: ResponseRow = {
					id: `${session}:${api.conversationId}:${api.taskId}:${message.timestamp}`,
					session,
					conversation: String(api.conversationId),
					turn: request?.turn ?? of.turn ?? `${api.conversationId}:${message.timestamp}`,
					at: message.timestamp > 0 ? epochOf(message.timestamp) : epochNow(),
					provider,
					providerName: api.models.getProvider(provider)?.name ?? message.provider,
					model: message.model,
					thinking: message.thinkingLevel ?? "",
					input: usage.input,
					output: usage.output,
					reasoning: usage.reasoning ?? 0,
					cacheRead: usage.cacheRead,
					cacheWrite: usage.cacheWrite,
					costInput: usage.cost.input,
					costOutput: usage.cost.output,
					costCacheRead: usage.cost.cacheRead,
					costCacheWrite: usage.cost.cacheWrite,
					costTotal: usage.cost.total,
					costBilled: usage.cost.totalFromProvider === true,
					durationMs,
					// Seen a commit late: never past the response's own end.
					ttftMs: ttftMs !== UNKNOWN && durationMs > 0 ? Math.min(ttftMs, durationMs) : ttftMs,
					contextTokens: usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite,
					contextWindow: known?.contextWindow ?? 0,
					stopReason: message.stopReason,
					toolMs: 0,
					toolCalls: 0,
				};
				of.last = row.id;
				send((ctx) => recorder.record(row, ctx));
			},
			afterTools: async (_assistant, results, api, context) => {
				const id = conversations.get(api.conversationId)?.last;
				if (id === undefined) return undefined;
				const spans: { start: number; end: number }[] = [];
				const captured: ToolSpanInput[] = [];
				let toolCalls = 0;
				for (const result of results) {
					const entry = await api.entry(result, context);
					for (const message of entry?.model ?? []) {
						if (message.role !== "toolResult") continue;
						toolCalls += 1;
						const took = Math.max(0, Math.round(message.durationMs ?? 0));
						spans.push({ start: message.timestamp - took, end: message.timestamp });
						const name = (message.toolName || "tool").slice(0, 64);
						captured.push({
							toolName: name,
							durationMs: took,
							isError: message.isError === true,
							at: message.timestamp > 0 ? epochOf(message.timestamp) : epochNow(),
						});
					}
				}
				// Keep only the top 8 slowest tool spans per round (name + duration + error flag only).
				captured.sort((a, b) => b.durationMs - a.durationMs);
				const round = {
					id,
					conversation: String(api.conversationId),
					toolMs: Math.round(covered(spans)),
					toolCalls,
					spans: captured.slice(0, 8),
				};
				send((ctx) => recorder.tools(round, ctx));
				return undefined;
			},
			onRunEnd: (_end, api) => {
				const of = conversations.get(api.conversationId);
				if (of === undefined) return;
				end(of.request);
				conversations.delete(api.conversationId);
				tellLive(null);
			},
		});
		self.contribute(HarnessPlugins, [defineExtension({ name: statsPlugin.id("recorder"), hooks: [hooks] })]);
	});

	// Contribute Pi-wide default compaction into Pi Roam's native `HarnessSettings` when configured by the owner.
	contribute(host, statsPlugin.id("compaction-defaults"), (self) => {
		const defaults = self.get(CompactionDefaults, {});
		const current = self.writable<RunSettings>({});
		const apply = (
			cfg: { readonly enabled: boolean; readonly reserveTokens: number; readonly keepRecentTokens: number } | null,
		) => {
			if (cfg === null) {
				current.set({});
			} else {
				current.set({
					compaction: {
						enabled: cfg.enabled,
						...(cfg.reserveTokens > 0 ? { reserveTokens: cfg.reserveTokens } : {}),
						...(cfg.keepRecentTokens > 0 ? { keepRecentTokens: cfg.keepRecentTokens } : {}),
					},
				});
			}
		};
		// on delivers the initial value once live. A synchronous read here races the remote reference.
		self.on(defaults.value, ({ value }) => apply(value));
		self.contribute(HarnessSettings, current);
	});
});

/** Whether this attempt's work is over (asked anew each time: it changes across awaits). */
function stopped(ctx: Context): boolean {
	return ctx.abortSignal?.aborted === true;
}

/** The characters a partial message streamed so far. */
function charsOf(message: { readonly content: AssistantMessage["content"] }): number {
	let chars = 0;
	for (const block of message.content) {
		if (block.type === "text") chars += block.text.length;
		else if (block.type === "thinking") chars += block.thinking.length;
		else chars += block.name.length + JSON.stringify(block.arguments ?? {}).length;
	}
	return chars;
}
