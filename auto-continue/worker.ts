// Worker facet for `auto-continue`:
// Watches opt-in threads on the host worker and continues cleanly after output-token cutoffs (`onYield`)
// or transient provider drops (`onRunEnd` with bounded exponential backoff + loop guard), even if the
// browser is closed. Strictly inert when `policy.enabled === false` (the default for every thread).

import { BACKGROUND_CONTEXT, contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, GenerationTask, hook, WorkerBusy, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { type AutoContinuePolicy, DEFAULT_AUTO_CONTINUE_POLICY, SessionAutoContinue } from "./contract.ts";
import { autoContinuePlugin } from "./plugin.ts";

const PERMANENT_ERROR_RE =
	/\b(401|403|unauthorized|forbidden|invalid[_ ]api[_ ]key|authentication|context[_ ]length|maximum context|too many tokens|content[_ ]policy|safety|billing|insufficient[_ ]quota|cancelled|aborted)\b/i;

const TRANSIENT_ERROR_RE =
	/(?:\b(?:429|500|502|503|504|529|rate[_ ]?limit|too many requests|temporarily unavailable|service unavailable|gateway timeout|bad gateway|econnreset|etimedout|eai_again|enotfound|socket hang up|fetch failed|network error|connection reset|stream closed|unexpected eof)\b|overloaded)/i;

/** Returns true only for clearly transient provider/network errors; never retries auth, billing, or context overflow. */
export function isTransientModelError(detail: string | undefined): boolean {
	if (!detail || detail.trim() === "") return false;
	if (PERMANENT_ERROR_RE.test(detail)) return false;
	return TRANSIENT_ERROR_RE.test(detail);
}

/** Computes bounded exponential backoff in ms (capped at 120s). */
export function backoffDelayMs(baseDelaySeconds: number, attemptIndex: number): number {
	const base = Math.max(2, Math.min(120, baseDelaySeconds));
	return Math.min(120, base * 2 ** Math.max(0, attemptIndex)) * 1000;
}

export default defineFacet((host) => {
	contribute(host, autoContinuePlugin.id("watcher"), (self) => {
		const runtime = self.registry(WorkerRuntime);
		const harnessReg = self.registry(SessionHarness);
		const session = runtime.value.session;
		const remote = self.get(SessionAutoContinue, { session });

		const busy = self.writable(0);
		self.contribute(WorkerBusy, busy);

		let policy: AutoContinuePolicy = DEFAULT_AUTO_CONTINUE_POLICY;
		const attemptsByConv = new Map<string, number>();
		const timersByConv = new Map<string, ReturnType<typeof setTimeout>>();

		const cancelTimer = (convKey: string) => {
			const existing = timersByConv.get(convKey);
			if (existing !== undefined) {
				clearTimeout(existing);
				timersByConv.delete(convKey);
				busy.set(timersByConv.size);
			}
		};

		self.on(remote.policy, (ev) => {
			if (ev.kind !== "value") return;
			const next = ev.value;
			policy = next;
			if (!next.enabled) {
				for (const key of [...timersByConv.keys()]) cancelTimer(key);
				attemptsByConv.clear();
			}
		});

		const extension = defineExtension({
			name: "auto-continue",
			hooks: [
				hook(GenerationTask, {
					onYield: (answer, api) => {
						if (!policy.enabled || !policy.continueOnLength) return undefined;
						if (answer.stopReason !== "length") return undefined;
						const key = String(api.conversationId);
						const used = attemptsByConv.get(key) ?? 0;
						if (used >= policy.maxRetries) return undefined;
						attemptsByConv.set(key, used + 1);
						return {
							kind: "continue",
							continue:
								"Continue cleanly from where your previous response stopped due to the output token limit.",
						};
					},

					onRunEnd: (end, api) => {
						const key = String(api.conversationId);
						if (end.kind === "answered") {
							attemptsByConv.delete(key);
							cancelTimer(key);
							return;
						}
						if (!policy.enabled) return;
						if (end.reason !== "model_error") return;
						if (!isTransientModelError(end.detail)) return;

						const used = attemptsByConv.get(key) ?? 0;
						if (used >= policy.maxRetries) return;
						if (timersByConv.has(key)) return;

						const delay = backoffDelayMs(policy.baseDelaySeconds, used);
						attemptsByConv.set(key, used + 1);
						const convId = api.conversationId;
						const timer = setTimeout(() => {
							timersByConv.delete(key);
							busy.set(timersByConv.size);
							if (!policy.enabled || runtime.value.ending) return;
							const open = harnessReg.value;
							if (!open || open.closing) return;
							void open.durable
								.conversation(convId, BACKGROUND_CONTEXT)
								.then((conv) => conv?.submit({ type: "continue" }, BACKGROUND_CONTEXT))
								.catch(() => {});
						}, delay);
						timersByConv.set(key, timer);
						busy.set(timersByConv.size);
					},
				}),
			],
		});

		self.contribute(HarnessPlugins, [extension]);
	});
});
