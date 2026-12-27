// Internal server-only local contract for zero-key `roam` CLI access from owner-approved
// `Local tools` ACP sessions on this host. Never registered as a remote contract, so browsers
// and external clients can never bind or invoke it.

import { arr, int, method, obj, opt, PersonId, type Static, str } from "@earendil-works/pi-roam/v1";
import { roamApiPlugin } from "./plugin.ts";

export const LocalBridgeQueryEntry = obj({
	k: str({ min: 1, max: 128 }),
	v: str({ max: 4096 }),
});

export const LocalBridgeRequest = obj({
	person: PersonId,
	personName: str({ max: 120 }),
	method: str({ min: 3, max: 10 }),
	subPath: str({ min: 1, max: 1024 }),
	query: arr(LocalBridgeQueryEntry, { max: 64 }),
	body: opt(str({ max: 524_288 })),
	scopes: arr(str({ min: 1, max: 64 }), { max: 64 }),
});
export type LocalBridgeRequest = Static<typeof LocalBridgeRequest>;

export const LocalBridgeResponse = obj({
	status: int(),
	contentType: str(),
	body: str(),
	requestId: str(),
});
export type LocalBridgeResponse = Static<typeof LocalBridgeResponse>;

export const RoamLocalBridge = roamApiPlugin.local("local-bridge", {
	version: 1,
	params: {},
	members: {
		dispatch: method(LocalBridgeRequest, LocalBridgeResponse),
	},
});
