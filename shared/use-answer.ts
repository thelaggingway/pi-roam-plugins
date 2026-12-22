// A page's read of one of its object's methods: asked when its key changes, on demand, and on a timer while the page
// shows. The latest asked wins; what was read stays while it is read again.

import type { Context } from "@earendil-works/pi-roam/v1";
import { type Owned, useAction } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";

export type Answer<T> = {
	/** What was read last for this key; `undefined` before the first answer. */
	readonly value: T | undefined;
	readonly error: string | undefined;
	readonly pending: boolean;
	readonly again: () => void;
};

export function useAnswer<T>(
	of: Owned,
	/** What is asked about: another one starts over. `undefined`: nothing asked. */
	key: string | undefined,
	read: (ctx: Context) => Promise<T>,
	everyMs?: number,
): Answer<T> {
	const { overlap, pending } = useAction(of);
	const [answer, setAnswer] = useState<{ readonly key: string; readonly value?: T; readonly error?: string }>();
	const newest = useRef(0);
	const ask = useEffectEvent(async (asked: string) => {
		const number = ++newest.current;
		const result = await overlap(read);
		if (number !== newest.current) return;
		if (result.kind === "done") setAnswer({ key: asked, value: result.value });
		else if (result.kind === "failed")
			setAnswer((last) => ({ ...(last?.key === asked ? last : {}), key: asked, error: result.error }));
	});
	const [round, setRound] = useState(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new round asks the same key again.
	useEffect(() => {
		if (key === undefined) return;
		void ask(key);
		if (everyMs === undefined) return;
		const timer = setInterval(() => {
			if (document.visibilityState === "visible") void ask(key);
		}, everyMs);
		return () => clearInterval(timer);
	}, [key, round, everyMs]);
	const again = useCallback(() => setRound((now) => now + 1), []);
	const shown = answer !== undefined && answer.key === key ? answer : undefined;
	return { value: shown?.value, error: shown?.error, pending, again };
}
