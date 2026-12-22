// Keys a plugin keeps in Pi's vault (`Secrets`), one per named slot, for its one seeded thing. The plugin's store holds
// only opaque tokens; a value leaves this object to the same plugin's server code alone, for one request.

import {
	arr,
	type Context,
	EpochMs,
	epochNow,
	type FacetHost,
	type KindName,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	type Plugin,
	query,
	str,
	type ThingId,
	union,
	until,
} from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";

const Slot = str({ min: 1, max: 100 });

/** The keys of `plugin`, bound to its seeded thing of kind `kind`. */
export function vaultOf<const P extends string>(plugin: Plugin<P>, kind: KindName) {
	const Tokens = plugin.table("key-tokens", {
		version: 1,
		columns: { slot: str(), token: str(), setAt: EpochMs },
		key: ["slot"],
	});
	const Keys = plugin.local("vault-keys", {
		version: 1,
		params: {},
		members: {
			/** The slots that hold a key now. */
			held: arr(str()),
			/** The key in `slot`, `null` for none. For the request about to be made: never kept, logged or answered on. */
			reveal: method(obj({ slot: Slot }), union([str(), nul()])),
			/** Puts `value` in `slot`, in the place of the one before. */
			put: method(obj({ slot: Slot, value: str({ min: 1, max: 8192 }) })),
			/** Empties `slot`; safe to repeat. */
			drop: method(obj({ slot: Slot })),
		},
	});
	const serve = (host: FacetHost<PiRoamPrincipal>): void => {
		host.serve(
			Keys,
			(_params, self) => {
				const tokens = self.table(Tokens);
				const secrets = self.get(Secrets, {});
				const one = self.get(OneThing, { kind });
				const builtIn = self.get(OneThing, { kind: FileVaultKind.name });
				const held = self.writable<string[]>([]);
				self.onLive(async (ctx) => {
					const found: string[] = [];
					for await (const row of tokens.rows(
						query(Tokens).orderBy((one) => one.slot, "asc"),
						ctx,
					))
						found.push(row.slot);
					held.set(found.sort());
				});
				const thing = async (ctx: Context): Promise<ThingId> => {
					await until(one.thing, (id) => id !== "", ctx);
					return one.thing.value as ThingId;
				};
				return {
					held: self.derive([held], ([now]) => now),
					reveal: async ({ slot }, ctx) => {
						const row = await self.tx((tx) => tx.get(tokens, { slot }), ctx);
						if (row === undefined) return null;
						const at = { thing: await thing(ctx), token: row.token };
						return await withSecret(secrets, at, (bytes) => new TextDecoder().decode(bytes), ctx);
					},
					put: async ({ slot, value }, ctx) => {
						const owner = await thing(ctx);
						// A new Pi makes its vault while plugins start: a value put before that is refused.
						await until(builtIn.thing, (id) => id !== "", ctx);
						const token = await secrets.put({ thing: owner, value: new TextEncoder().encode(value) }, ctx);
						const before = await self.tx(async (tx) => {
							const row = await tx.get(tokens, { slot });
							tx.put(tokens, { slot, token, setAt: epochNow() });
							return row?.token;
						}, ctx);
						held.set([...new Set([...held.value, slot])].sort());
						if (before !== undefined) await secrets.remove({ thing: owner, token: before }, ctx);
						return null;
					},
					drop: async ({ slot }, ctx) => {
						const before = await self.tx(async (tx) => {
							const row = await tx.get(tokens, { slot });
							tx.delete(tokens, { slot });
							return row?.token;
						}, ctx);
						held.set(held.value.filter((one) => one !== slot));
						if (before !== undefined) await secrets.remove({ thing: await thing(ctx), token: before }, ctx);
						return null;
					},
				};
			},
			{ untraced: true },
		);
	};
	return { Keys, serve };
}
