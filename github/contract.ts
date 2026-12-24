import { arr, bool, int, method, obj, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { github } from "./plugin.ts";
export const LIMIT = 500;
const Repository = obj({
	id: str({ max: 24 }),
	name: str({ max: 160 }),
	visibility: str({ max: 12 }),
	description: str({ max: 200 }),
});
export type Repository = Static<typeof Repository>;
const Snapshot = obj({
	repos: arr(Repository, { max: LIMIT }),
	expires: int(),
	notice: str({ max: 300 }),
	blocked: bool(),
});
export type Snapshot = Static<typeof Snapshot>;
export const Repositories = github.remote("repositories", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ owner: str() }),
	state: { snapshot: Snapshot },
	methods: { refresh: method(obj({ lazy: bool() }), bool()), clear: method(obj({}), bool()) },
});
export const Inline = github.preference<boolean>("inline", { version: 1, schema: bool(), default: false });
export const Lazy = github.preference<boolean>("lazy", { version: 1, schema: bool(), default: false });
