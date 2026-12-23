// Shared contract for `auto-continue`: opt-in per-thread transient failure recovery policy (OFF by default).

import { bool, int, method, obj, opt, Server, SessionId, type Static } from "@earendil-works/pi-roam/v1";
import { autoContinuePlugin } from "./plugin.ts";

export const AutoContinuePolicy = obj({
	/** Disabled by default on every thread unless explicitly enabled. */
	enabled: bool(),
	/** Maximum consecutive automatic continuations before stopping (1–10). */
	maxRetries: int({ min: 1, max: 10 }),
	/** Automatically continue when a response stops with `length` (max output tokens). */
	continueOnLength: bool(),
	/** Base exponential backoff delay in seconds before retrying a transient error. */
	baseDelaySeconds: int({ min: 2, max: 120 }),
});
export type AutoContinuePolicy = Static<typeof AutoContinuePolicy>;

export const DEFAULT_AUTO_CONTINUE_POLICY: AutoContinuePolicy = {
	enabled: false,
	maxRetries: 3,
	continueOnLength: true,
	baseDelaySeconds: 5,
};

export const SessionAutoContinue = autoContinuePlugin.remote("policy", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({ canConfigure: bool() }),
	state: {
		policy: AutoContinuePolicy,
		canConfigure: bool(),
	},
	methods: {
		setPolicy: method(
			obj({
				enabled: opt(bool()),
				maxRetries: opt(int({ min: 1, max: 10 })),
				continueOnLength: opt(bool()),
				baseDelaySeconds: opt(int({ min: 2, max: 120 })),
			}),
			AutoContinuePolicy,
		),
	},
});
