import { arr, bool, int, method, obj, oneOf, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { domains, Receipt, SharedInput } from "./contract.ts";
import { knowledge } from "./plugin.ts";
export const Grant = obj({ id: str(), name: str(), write: bool(), created: int(), expires: int() });
export const Removal = obj({ id: str(), title: str(), version: int(), reason: str(), by: str(), at: int() });
export const Event = obj({ at: int(), by: str(), action: str(), id: str() });
export const Summary = obj({ keys: arr(Grant), requests: arr(Removal), count: int(), audit: arr(Event) });
export type Summary = Static<typeof Summary>;
export const Card = obj({
	id: str(),
	domain: oneOf(...domains),
	project: str(),
	title: str(),
	source: str(),
	body: str(),
	version: int(),
	by: str(),
	at: int(),
	indexed: bool(),
});
export type Card = Static<typeof Card>;
export const Mint = obj({ name: str({ min: 1, max: 64 }), write: bool(), days: int({ min: 1, max: 365 }) });
export const Decision = obj({ id: str(), version: int(), approve: bool() });
export const Browse = obj({ query: str({ max: 220 }), offset: int({ min: 0 }) });
export const Results = obj({ total: int(), items: arr(Card) });
export const Titles = arr(obj({ id: str(), title: str(), project: str(), domain: str(), version: int() }));
export const SharedManager = knowledge.remote("shared-manager", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { status: Summary },
	methods: {
		create: method(SharedInput, Receipt),
		mint: method(Mint, obj({ token: str() })),
		revoke: method(obj({ id: str() })),
		decide: method(Decision),
		browse: method(Browse, Results),
		titles: method(obj({ query: str({ max: 220 }) }), Titles),
	},
});
