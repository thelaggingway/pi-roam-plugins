// A service plugin's names, made the same way for each: its key's kind, the owner's object over the service, its app
// and its words. Answers are the service's own JSON, which the page reads as a trust boundary (`shared/json.ts`).

import {
	admin,
	arr,
	bool,
	int,
	map,
	method,
	obj,
	oneOf,
	opt,
	type Plugin,
	Server,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";

const Path = arr(str({ min: 1, max: 200 }), { max: 6 });

/** The names of the plugin of service `title`. */
export function serviceNames(plugin: Plugin<string>, title: string) {
	const messages = plugin.messages({
		en: {
			app: title,
			cmdOpen: `${title}: Open ${title}`,
			kind: `${title} key`,
			tickManage: "Manage",
			badBase: "The address must start with https:// (http:// only for this device).",
			needsKey: "Give the key again: the address changed.",
			noPath: "This path isn't one the app may ask for.",
			unreachable: `${title} did not answer.`,
			refused: (why: string) => `${title}: ${why}`,
		},
	});
	return {
		plugin,
		title,
		messages,
		/** Holds the saved key's life: one in the Pi, its key in Pi's vault. */
		KeyKind: plugin.thing("key", {
			version: 1,
			state: { saved: bool() },
			ticks: { manage: { label: messages.message("tickManage"), for: "people", gives: ["saved"], atLeast: admin } },
			seed: { name: `${title} key`, input: {} },
		}),
		Service: plugin.remote("service", {
			version: 1,
			params: {},
			hostAddress: () => Server(),
			admission: obj({}),
			state: { connection: obj({ base: str(), mode: oneOf("live", "demo") }), revision: int() },
			methods: {
				/** Sets the address and, given one, the key. Another host's address drops the key kept for the old one. */
				connect: method(obj({ base: str({ max: 500 }), key: opt(str({ min: 1, max: 4000 })) })),
				/** Forgets the address and the key. */
				disconnect: method(),
				/** A read of a listed path; the service's JSON. */
				read: method(obj({ path: Path, query: opt(map(str({ max: 500 }))) }), unknown()),
				/** A write to a listed path; the service's JSON. */
				write: method(obj({ path: Path, body: unknown() }), unknown()),
				/** An address the page's `EventSource` opens for an hour: the service's stream through Pi's server. */
				stream: method(obj({ path: Path }), obj({ url: str() })),
			},
		}),
		App: plugin.app("app"),
		/** Where the server relays the service's streams to the page. */
		streamPath: `/x/${plugin.name}/stream`,
	};
}

export type ServiceNames = ReturnType<typeof serviceNames>;
