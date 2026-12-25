import type { Context } from "@earendil-works/pi-roam/v1";
import type { HookApi, RunEndApi } from "@earendil-works/pi-roam/v1/worker";
import { generateSmartTitle, type TitleIssue, type TitleModel } from "./smart-title.ts";

/**
 * One per worker facet. OpenHarness exposes no models. Unlike task APIs, RunEndApi belongs
 * to no task and reads the harness's current Models on every access. Keep that accessor,
 * not a snapshot of providers, so changes in grants and configured endpoints take effect.
 * A cold worker has no binding; never substitute another provider or submit a prompt.
 */
export function createBoundlessWorker() {
	let epoch = 0;
	let source: Pick<RunEndApi, "models"> | undefined;
	let pending: { models: HookApi["models"]; signal: AbortSignal } | undefined;
	function models() {
		try {
			return source?.models ?? (pending && !pending.signal.aborted ? pending.models : undefined);
		} catch {
			return undefined;
		}
	}
	return {
		// Only during cold start. Do not retain a task API beyond its invocation.
		beforeRequest(api: Pick<HookApi, "models">, context: Context) {
			const signal = context.abortSignal;
			if (source || !signal || signal.aborted) return;
			pending = { models: api.models, signal };
			signal.addEventListener(
				"abort",
				() => {
					if (pending?.signal === signal) pending = undefined;
				},
				{ once: true },
			);
		},
		bind(api: Pick<RunEndApi, "models"> | undefined) {
			if (!api) epoch++;
			pending = undefined;
			source = api;
		},
		models,
		/** Only for an authorized server request, with the owner's resolved @qwen4-bless choice. */
		async title(
			choice: TitleModel,
			excerpt: string,
			ctx: Context,
			report?: (issue: TitleIssue) => void,
		): Promise<string | undefined> {
			if (ctx.abortSignal?.aborted) return undefined;
			const started = epoch;
			const current = models();
			if (!current) return undefined;
			const result = await generateSmartTitle(current, choice, excerpt, ctx.abortSignal, report);
			return started === epoch && models() ? result : undefined;
		},
	};
}
