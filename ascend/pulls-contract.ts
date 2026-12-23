import { arr, bool, int, method, obj, opt, Server, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { ascendPlugin } from "./plugin.ts";
import { MAX_PULLS } from "./pulls.ts";

const url = str({ min: 1, max: 200 });
export const PullFields = {
	session: SessionId,
	url,
	repo: str(),
	number: int(),
	state: str(),
	title: str(),
	isDraft: bool(),
	syncedAt: int(),
	checkedAt: int(),
	linkedAt: int(),
};
export const Pull = obj(PullFields);
export type Pull = Static<typeof Pull>;
export const RecordLinks = obj({ urls: arr(url, { max: MAX_PULLS }), changed: bool(), number: opt(int({ min: 1 })) });
export const PullRecorder = ascendPlugin.remote("pull-recorder", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: { record: method(RecordLinks) },
});
export const PullList = ascendPlugin.remote("pull-list", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ owner: bool() }),
	state: { revision: int() },
	methods: {
		list: method(obj({ sessions: arr(SessionId, { max: 200 }) }), obj({ rows: arr(Pull) })),
		refresh: method(obj({ session: SessionId, url })),
	},
});
