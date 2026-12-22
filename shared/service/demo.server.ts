// What the services' stand-ins share: invented times, a pause, an event stream. Each speaks its service's own paths,
// JSON and event streams in process, so the demo runs the relay itself.

export const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type Frame = { readonly event?: string; readonly id?: string; readonly data: unknown };

/** An event stream of what `frames` yields, ended when the reader goes. */
export function streamed(frames: (signal: AbortSignal) => AsyncGenerator<Frame>): Response {
	const gone = new AbortController();
	const running = frames(gone.signal);
	const encoder = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		pull: async (controller) => {
			const { done, value } = await running.next();
			if (done || gone.signal.aborted) return controller.close();
			const { event, id, data } = value;
			const head = `${id === undefined ? "" : `id: ${id}\n`}${event === undefined ? "" : `event: ${event}\n`}`;
			controller.enqueue(encoder.encode(`${head}data: ${JSON.stringify(data)}\n\n`));
		},
		cancel: () => gone.abort(),
	});
	return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

export const none = () => Response.json({ error: { message: "not found" } }, { status: 404 });
