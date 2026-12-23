// Shared contract for `roam-api`: owner-only native API key management (NEVER callable via external API keys).

import {
	arr,
	bool,
	EpochMs,
	int,
	method,
	nul,
	obj,
	opt,
	PersonId,
	Server,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { roamApiPlugin } from "./plugin.ts";

export const ApiKeyMetadata = obj({
	id: str({ min: 1, max: 64 }),
	name: str({ min: 1, max: 120 }),
	/** Non-secret prefix/suffix hint (e.g. `piroam_ab12cd34_…9f8e`). */
	hint: str({ max: 64 }),
	scopes: arr(str({ max: 64 })),
	ownerPerson: PersonId,
	ownerName: str({ max: 160 }),
	createdAt: EpochMs,
	expiresAt: union([EpochMs, nul()]),
	revokedAt: union([EpochMs, nul()]),
	lastUsedAt: union([EpochMs, nul()]),
	useCount: int({ min: 0 }),
});
export type ApiKeyMetadata = Static<typeof ApiKeyMetadata>;

export const CreatedApiKey = obj({
	key: ApiKeyMetadata,
	/** Shown ONCE on creation; never stored in SQLite or returned again. */
	plaintextToken: str({ min: 20, max: 200 }),
});
export type CreatedApiKey = Static<typeof CreatedApiKey>;

export const ApiAuditEntry = obj({
	at: EpochMs,
	requestId: str(),
	keyId: str(),
	method: str(),
	path: str(),
	status: int(),
	durationMs: int(),
});
export type ApiAuditEntry = Static<typeof ApiAuditEntry>;

export const ApiKeyManager = roamApiPlugin.remote("keys", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({
		isOwnerWithSignIn: bool(),
		person: opt(PersonId),
		personName: opt(str()),
	}),
	state: {
		keys: arr(ApiKeyMetadata),
		audit: arr(ApiAuditEntry),
		canManage: bool(),
		basePath: str(),
	},
	methods: {
		create: method(
			obj({
				name: str({ min: 1, max: 120 }),
				scopes: arr(str({ max: 64 }), { min: 1, max: 40 }),
				expiresInDays: opt(int({ min: 1, max: 3650 })),
			}),
			CreatedApiKey,
		),
		updateScopes: method(
			obj({
				id: str({ min: 1, max: 64 }),
				scopes: arr(str({ max: 64 }), { min: 1, max: 40 }),
			}),
			ApiKeyMetadata,
		),
		revoke: method(obj({ id: str({ min: 1, max: 64 }) }), ApiKeyMetadata),
		remove: method(obj({ id: str({ min: 1, max: 64 }) }), bool()),
	},
});
