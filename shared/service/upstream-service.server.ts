// The service behind the owner's object: its address, key and way to send, and its streams read piece by piece.

import { type Context, invalid } from "@earendil-works/pi-roam/v1";
import { record, text } from "../json.ts";
import { ask, bodyOf, type Send, segments, type Upstream, within } from "../upstream.server.ts";
import type { ServiceNames } from "./contract.ts";
import { allows, type ServicePaths } from "./service.ts";

const TIMEOUT_MS = 30_000;
/** How often a followed read is asked again. */
const FOLLOW_MS = 2000;
/** A comment this often keeps a quiet follow open through proxies. */
const QUIET_MS = 15_000;

/** The service's address and key as they are now: no key, the demo. */
export type Lookup = (ctx: Context) => Promise<{ readonly base: string; readonly key: string | null }>;

export class UpstreamService {
	readonly #service: ServicePaths;
	readonly #messages: ServiceNames["messages"];
	readonly #demo: Send;
	readonly #lookup: Lookup;

	/** `demo` answers while there is no key. */
	constructor(service: ServicePaths, messages: ServiceNames["messages"], demo: Send, lookup: Lookup) {
		this.#service = service;
		this.#messages = messages;
		this.#demo = demo;
		this.#lookup = lookup;
	}

	async read(path: readonly string[], query: Record<string, string> | undefined, ctx: Context) {
		if (!allows(this.#service.reads, path)) throw this.#noPath();
		return await this.#json(path, ctx, { method: "GET", query });
	}

	async write(path: readonly string[], body: unknown, ctx: Context) {
		if (!allows(this.#service.writes, path)) throw this.#noPath();
		return await this.#json(path, ctx, { method: "POST", body });
	}

	/** Whether `path` may be streamed. */
	streams(path: readonly string[]): boolean {
		return allows(this.#service.streams, path) || allows(this.#service.follows, path);
	}

	/**
	 * Opens the event stream at `path`: the service's own, or a followed read's changes. `lastEventId` resumes where the
	 * reader was. Refused with the service's status where it opened none. Ends with `signal`.
	 */
	async open(
		path: readonly string[],
		lastEventId: string | null,
		signal: AbortSignal,
		ctx: Context,
	): Promise<
		| { readonly kind: "open"; readonly body: AsyncIterable<Uint8Array> }
		| { readonly kind: "refused"; readonly status: number }
	> {
		const upstream = await this.#upstream(ctx);
		const at = segments(...path);
		if (at === undefined || !this.streams(path)) return { kind: "refused", status: 404 };
		if (allows(this.#service.follows, path)) return { kind: "open", body: followed(upstream, at, signal) };
		const headers = {
			accept: "text/event-stream",
			...(lastEventId === null ? {} : { "last-event-id": lastEventId }),
		};
		const response = await ask(upstream, { method: "GET", path: at, headers, signal });
		const type = response.headers.get("content-type") ?? "";
		if (!response.ok || response.body === null || !type.startsWith("text/event-stream")) {
			await response.body?.cancel();
			return { kind: "refused", status: response.ok ? 502 : response.status >= 400 ? response.status : 502 };
		}
		return { kind: "open", body: response.body };
	}

	#noPath() {
		return invalid("args", `${this.#service.title}: a path that isn't listed`, {
			message: this.#messages.message("noPath"),
		});
	}

	async #upstream(ctx: Context): Promise<Upstream> {
		const { base, key } = await this.#lookup(ctx);
		return key === null || base === ""
			? { base: this.#service.base || "http://localhost", key: null, send: this.#demo }
			: { base, key, send: fetch };
	}

	async #json(
		path: readonly string[],
		ctx: Context,
		asked: {
			readonly method: "GET" | "POST";
			readonly query?: Record<string, string> | undefined;
			readonly body?: unknown;
		},
	): Promise<unknown> {
		const at = segments(...path);
		if (at === undefined) throw this.#noPath();
		const { title } = this.#service;
		let status: number;
		let body: unknown;
		try {
			const response = await ask(await this.#upstream(ctx), {
				...asked,
				path: at,
				signal: within(TIMEOUT_MS, ctx.abortSignal),
			});
			status = response.status;
			body = await bodyOf(response);
		} catch (error) {
			if (ctx.abortSignal?.aborted === true) throw error;
			throw invalid("args", `${title}: did not answer`, {
				message: this.#messages.message("unreachable"),
			});
		}
		if (status >= 200 && status < 300) return body;
		const said = record(body);
		const why = [said.message, record(said.error).message, said.error, said._tag]
			.map(text)
			.find(Boolean)
			?.slice(0, 300);
		throw invalid("args", `${title}: answered ${status}`, {
			message: this.#messages.message("refused", why ?? `it answered ${status}`),
		});
	}
}

const MAX_PAGES = 50;

/** Reads `path`, following `nextCursor` pages when present (e.g. Amp's oldest-first message list). */
async function readAllPages(
	upstream: Upstream,
	path: string,
	etag: string | null,
	signal: AbortSignal,
): Promise<
	| { readonly kind: "not-modified" }
	| { readonly kind: "refused"; readonly status: number }
	| { readonly kind: "ok"; readonly body: unknown; readonly etag: string | null }
> {
	const first = await ask(upstream, {
		method: "GET",
		path,
		query: { limit: "100" },
		headers: etag === null ? {} : { "if-none-match": etag },
		signal: within(TIMEOUT_MS, signal),
	});
	if (first.status === 304) {
		await first.body?.cancel();
		return { kind: "not-modified" };
	}
	if (first.status !== 200) {
		await first.body?.cancel();
		return { kind: "refused", status: first.status };
	}
	const firstEtag = first.headers.get("etag");
	const firstBody = await bodyOf(first);
	const page = record(firstBody);
	let cursor = text(page.nextCursor);
	if (cursor === "" || !Array.isArray(page.messages)) return { kind: "ok", body: firstBody, etag: firstEtag };

	const all: unknown[] = [...page.messages];
	const seen = new Set<string>();
	for (let n = 1; cursor !== "" && !seen.has(cursor) && n < MAX_PAGES && !signal.aborted; n++) {
		seen.add(cursor);
		const next = await ask(upstream, {
			method: "GET",
			path,
			query: { limit: "100", cursor },
			signal: within(TIMEOUT_MS, signal),
		});
		if (next.status !== 200) {
			await next.body?.cancel();
			return { kind: "refused", status: next.status };
		}
		const nextPage = record(await bodyOf(next));
		if (Array.isArray(nextPage.messages)) all.push(...nextPage.messages);
		cursor = text(nextPage.nextCursor);
	}
	// Multi-page threads must not reuse page 1's ETag, or new messages on later pages would be skipped by 304.
	return { kind: "ok", body: { ...page, messages: all, nextCursor: cursor || undefined }, etag: null };
}

/** The read at `path` as an event stream: its JSON whenever it changed, asked again until `signal` ends it. */
async function* followed(upstream: Upstream, path: string, signal: AbortSignal): AsyncGenerator<Uint8Array> {
	const encoder = new TextEncoder();
	let etag: string | null = null;
	let last = "";
	let saidAt = Date.now();
	yield encoder.encode("retry: 2000\n\n");
	while (!signal.aborted) {
		const res = await readAllPages(upstream, path, etag, signal);
		if (res.kind === "ok") {
			etag = res.etag;
			const now = JSON.stringify(res.body);
			if (now !== last) {
				last = now;
				saidAt = Date.now();
				yield encoder.encode(`event: changed\ndata: ${now}\n\n`);
			}
		} else if (res.kind === "refused") {
			yield encoder.encode(`event: refused\ndata: ${JSON.stringify({ status: res.status })}\n\n`);
			return;
		}
		if (Date.now() - saidAt > QUIET_MS) {
			saidAt = Date.now();
			yield encoder.encode(": quiet\n\n");
		}
		await new Promise<void>((resolve) => {
			const timer = setTimeout(done, FOLLOW_MS);
			function done() {
				clearTimeout(timer);
				signal.removeEventListener("abort", done);
				resolve();
			}
			signal.addEventListener("abort", done, { once: true });
		});
	}
}
