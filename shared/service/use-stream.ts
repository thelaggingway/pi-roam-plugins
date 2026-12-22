// A relayed event stream in a component: opened while it shows, closed with it. `EventSource` opens a dropped one again
// by itself and says where it was; an address lasts an hour, so a refused one is asked for anew.

import type { Context } from "@earendil-works/pi-roam/v1";
import { type Owned, useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useState } from "react";

export type StreamState = "opening" | "open" | "waiting" | "ended";

export function useStream(
	of: Owned,
	/** What is streamed; another key opens another stream, `undefined` none. */
	key: string | undefined,
	open: (ctx: Context) => Promise<{ readonly url: string }>,
	events: readonly string[],
	onEvent: (event: string, data: unknown) => void,
): { readonly state: StreamState; readonly error: string | undefined } {
	const { overlap } = useAction(of);
	const [state, setState] = useState<StreamState>("opening");
	const [error, setError] = useState<string>();
	const [round, setRound] = useState(0);
	const address = useEffectEvent(() => overlap(open));
	const told = useEffectEvent(onEvent);
	const names = events.join(" ");
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new round opens the same stream at a new address.
	useEffect(() => {
		if (key === undefined) return;
		let source: EventSource | undefined;
		let again: ReturnType<typeof setTimeout> | undefined;
		let gone = false;
		setState("opening");
		void address().then((result) => {
			if (gone) return;
			if (result.kind !== "done") return setError(result.kind === "failed" ? result.error : undefined);
			setError(undefined);
			source = new EventSource(result.value.url);
			source.onopen = () => setState("open");
			source.onerror = () => {
				// Closed for good (a refusal, not a drop): another address, after a while.
				if (source?.readyState !== EventSource.CLOSED) return setState("waiting");
				setState("waiting");
				again = setTimeout(() => setRound((now) => now + 1), 5000);
			};
			for (const name of names.split(" "))
				source.addEventListener(name, (event) => {
					// A dropped connection is an `error` event too, without data.
					if (!(event instanceof MessageEvent)) return;
					told(name, parsed(event.data));
					if (name !== "done") return;
					source?.close();
					setState("ended");
				});
		});
		return () => {
			gone = true;
			source?.close();
			clearTimeout(again);
		};
	}, [key, names, round]);
	return { state, error };
}

function parsed(data: unknown): unknown {
	try {
		return JSON.parse(String(data));
	} catch {
		return data;
	}
}
