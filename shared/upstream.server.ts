// One request to another service's API with its key, from Pi's server. The key goes to the configured origin alone:
// a path can't leave it, a redirect is refused, and an answer never carries a header back.

/** How a request is sent: `fetch`, or a stand-in with its shape (a demo, a test). */
export type Send = (request: Request) => Promise<Response>;

export type Upstream = { readonly base: string; readonly key: string | null; readonly send: Send };

export type Asked = {
	readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	/** Below the base, no leading slash, its segments already encoded (`segments`). */
	readonly path: string;
	readonly query?: Readonly<Record<string, string>> | undefined;
	readonly body?: unknown;
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly signal: AbortSignal;
};

/** The base of an API: https, or http on this machine alone, with no credentials, query or fragment. `undefined`: no. */
export function baseOf(text: string): string | undefined {
	let url: URL;
	try {
		url = new URL(text.trim());
	} catch {
		return undefined;
	}
	const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
	if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return undefined;
	if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return undefined;
	return url.href.replace(/\/+$/, "");
}

/** `parts` as one path, each encoded; `undefined` for an empty or dot segment, which would name another path. */
export function segments(...parts: readonly string[]): string | undefined {
	return parts.some((part) => part === "" || part === "." || part === "..")
		? undefined
		: parts.map((part) => encodeURIComponent(part)).join("/");
}

/** Sends `asked` to `upstream`; the answer as it came, its body unread. Rejects where no answer came. */
export async function ask({ base, key, send }: Upstream, asked: Asked): Promise<Response> {
	const url = new URL(`${base}/${asked.path}`);
	if (!url.href.startsWith(`${base}/`)) throw new Error("the path leaves the API");
	for (const [name, value] of Object.entries(asked.query ?? {})) url.searchParams.set(name, value);
	const headers = new Headers({ accept: "application/json", ...asked.headers, "user-agent": "pi-roam-plugin" });
	if (key !== null) headers.set("authorization", `Bearer ${key}`);
	const body = asked.body === undefined ? undefined : JSON.stringify(asked.body);
	if (body !== undefined) headers.set("content-type", "application/json");
	// Never followed: a redirect would send the key on, or hand another host's page back as the API's.
	return await send(
		new Request(url, {
			method: asked.method,
			headers,
			redirect: "manual",
			signal: asked.signal,
			...(body === undefined ? {} : { body }),
		}),
	);
}

/** The most of an answer that is read. */
const BODY_MAX = 8 * 1024 * 1024;

/** An answer's body as JSON; its text where it is none; `null` when empty. */
export async function bodyOf(response: Response): Promise<unknown> {
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of response.body ?? []) {
		size += chunk.byteLength;
		if (size > BODY_MAX) throw new Error("the answer is too large");
		chunks.push(chunk);
	}
	const text = Buffer.concat(chunks).toString("utf8");
	if (text === "") return null;
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
}

/** `signal` or `ms` milliseconds, whichever ends first. */
export function within(ms: number, signal: AbortSignal | undefined): AbortSignal {
	const timeout = AbortSignal.timeout(ms);
	return signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
}
