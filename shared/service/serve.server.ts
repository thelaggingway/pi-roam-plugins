// A service on the server: its key in Pi's vault, its address, the owner's object over it, and the route that relays its
// event streams to the page.

import { type Ctx, contribute, defineFacet, invalid, isChordError, method, obj, str } from "@earendil-works/pi-roam/v1";
import {
	abortWhenLost,
	admitOwner,
	Http,
	type HttpRequest,
	type HttpResponse,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { baseOf, type Send } from "../upstream.server.ts";
import { vaultOf } from "../vault.server.ts";
import type { ServiceNames } from "./contract.ts";
import type { ServicePaths } from "./service.ts";
import { UpstreamService } from "./upstream-service.server.ts";

const SLOT = "key";

/**
 * The server facet of service `service`. `demo` answers while there is no key: one for the object that writes and the
 * route that streams, so what one is told the other streams.
 */
export function serviceFacet(names: ServiceNames, service: ServicePaths, demo: Send) {
	const { plugin, messages, KeyKind, Service, streamPath } = names;
	const vault = vaultOf(plugin, KeyKind.name);
	/** The address as its owner set it; "": the default. */
	const Base = plugin.document("base", {
		schema: obj({ base: str() }),
		version: 1,
		persist: true,
		// One short address: each change is stored whole.
		checkpointWhen: () => true,
		initial: () => ({ base: "" }),
	});
	const Address = plugin.local("address", {
		version: 1,
		params: {},
		members: { base: str(), set: method(obj({ base: str() })) },
	});
	const { title } = service;
	const now = (base: string) => base || service.base;

	return defineFacet((host) => {
		vault.serve(host);
		thingServer(host, KeyKind, {
			implement: ({ self }) => {
				const { held } = self.get(vault.Keys, {});
				return { saved: () => self.derive([held], ([slots]) => slots.includes(SLOT)) };
			},
		});
		host.serve(Address, (_params, self) => {
			const kept = self.document(Base);
			return {
				base: self.derive([kept], ([{ base }]) => base),
				set: ({ base }, ctx) =>
					self.tx(async (tx) => {
						(await tx.draft(kept)).base = base;
						return null;
					}, ctx),
			};
		});
		host.serve(
			Service,
			(_params, _principal, _admitted, self) => {
				const keys = self.get(vault.Keys, {});
				const address = self.get(Address, {});
				const signIns = self.get(SignIns, {});
				const upstream = new UpstreamService(service, messages, demo, async (ctx) => ({
					base: now(address.base.value),
					key: await keys.reveal({ slot: SLOT }, ctx),
				}));
				const revision = self.writable(0);
				const changed = () => revision.set(revision.value + 1);
				return {
					connection: self.derive([address.base, keys.held], ([base, held]) => ({
						base: now(base),
						mode: held.includes(SLOT) ? ("live" as const) : ("demo" as const),
					})),
					revision: self.derive([revision], ([value]) => value),
					connect: async ({ base, key }, ctx) => {
						const next = baseOf(base);
						if (next === undefined)
							throw invalid("args", `${title}: an address that isn't https`, {
								message: messages.message("badBase"),
							});
						const moved = new URL(now(address.base.value)).origin !== new URL(next).origin;
						if (key === undefined && moved && keys.held.value.includes(SLOT))
							throw invalid("args", `${title}: a new address needs its key`, {
								message: messages.message("needsKey"),
							});
						// The key before the address: at no time would the old key go to the new address.
						if (key !== undefined && moved) await keys.drop({ slot: SLOT }, ctx);
						await address.set({ base: next }, ctx);
						if (key !== undefined) await keys.put({ slot: SLOT, value: key.trim() }, ctx);
						changed();
						return null;
					},
					disconnect: async (ctx) => {
						await keys.drop({ slot: SLOT }, ctx);
						await address.set({ base: "" }, ctx);
						changed();
						return null;
					},
					read: ({ path, query }, ctx) => upstream.read(path, query, ctx),
					write: ({ path, body }, ctx) => upstream.write(path, body, ctx),
					stream: async ({ path }, ctx) => {
						if (!upstream.streams(path))
							throw invalid("args", `${title}: no such stream`, { message: messages.message("noPath") });
						const { principal } = ctx;
						if (principal?.kind !== "person" || principal.signIn === undefined)
							throw invalid("args", `${title}: a stream needs a sign-in`);
						// An hour, not once: `EventSource` opens the same address again when a stream drops.
						return await signIns.urlToken(
							{ signIn: principal.signIn, path: `${streamPath}/${path.join("/")}`, lasts: "hour" },
							ctx,
						);
					},
				};
			},
			// Untraced: `connect`'s argument is a key.
			{ admit: admitOwner, untraced: true },
		);
		contribute(host, plugin.id("streams"), (self) => {
			const keys = self.get(vault.Keys, {});
			const address = self.get(Address, {});
			const upstream = new UpstreamService(service, messages, demo, async (ctx) => ({
				base: now(address.base.value),
				key: await keys.reveal({ slot: SLOT }, ctx),
			}));
			self.contribute(Http, {
				routes: { [`GET ${streamPath}/*`]: { handler: (request, ctx) => relay(Service, upstream, request, ctx) } },
			});
		});
	});
}

/** Relays one stream to the person who asked, for as long as they are the owner and the request lasts. */
async function relay(
	Service: ServiceNames["Service"],
	upstream: UpstreamService,
	request: HttpRequest,
	ctx: Ctx,
): Promise<HttpResponse> {
	const path = (request.params["*"] ?? "").split("/");
	if (!upstream.streams(path)) return { kind: "error", status: 404 };
	// Held as the person, so admission decides, and again whenever it changes.
	const held = await ctx.get(Service, {}).catch((error: unknown) => {
		if (isChordError(error, "forbidden")) return undefined;
		throw error;
	});
	if (held === undefined) return { kind: "error", status: 403 };
	const lost = new AbortController();
	abortWhenLost(held, "connection", lost, ctx);
	const end = () => {
		lost.abort();
		held.release();
	};
	ctx.abortSignal?.addEventListener("abort", end, { once: true });
	const opened = await upstream
		.open(path, request.headers.get("last-event-id"), lost.signal, ctx)
		.catch(() => ({ kind: "refused", status: 502 }) as const);
	if (opened.kind === "refused") {
		end();
		return { kind: "error", status: opened.status };
	}
	const chunks = opened.body[Symbol.asyncIterator]();
	let rest: Uint8Array = new Uint8Array();
	return {
		kind: "bytes",
		mime: "text/event-stream",
		headers: { "cache-control": "no-store", "x-accel-buffering": "no" },
		read: async (_offset, length) => {
			while (rest.byteLength === 0) {
				// A stream cut on the way ends here as a closed one: the page's `EventSource` opens it again.
				const next = await chunks.next().catch(() => ({ done: true, value: undefined }) as const);
				if (next.done === true) {
					end();
					return new Uint8Array();
				}
				rest = next.value;
			}
			const chunk = rest.subarray(0, length);
			rest = rest.subarray(length);
			return chunk;
		},
	};
}
