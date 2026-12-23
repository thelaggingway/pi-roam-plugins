// Server facet for `roam-api`:
// - Serves `ApiKeyStore` (SHA-256 hashed key storage + redacted audit log).
// - Serves `ApiKeyManager` (owner-only native RPC requiring a real `signIn` — NEVER callable by API keys or workers).
// - Contributes `/x/roam-api/v1/*` routes to Pi Roam's native `Http` registry (public: true, with mandatory
//   independent Bearer API key authentication inside `createV1HttpHandler`).

import {
	type Admission,
	type Admit,
	allow,
	constant,
	contribute,
	defineFacet,
	deny,
	type PersonId,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { callerKey, Http, OwnerAccess, ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { ApiKeyManager, ApiSettingsKind } from "./contract.ts";
import { createV1HttpHandler } from "./http.server.ts";
import { ApiKeyStore, requireRealOwnerSignIn, serveKeyStore } from "./keys.server.ts";
import { roamApiPlugin } from "./plugin.ts";

const V1_BASE_PATH = roamApiPlugin.route("v1");
const V1_WILDCARD = `${V1_BASE_PATH}/*`;

type ManagerAdmission = {
	readonly isOwnerWithSignIn: boolean;
	readonly person?: PersonId;
	readonly personName?: string;
};

/** Strictly requires a real signed-in Pi owner person (`signIn` present) — rejects workers & API principals! */
const keyManagerAccess: Admit<typeof ApiKeyManager, PiRoamPrincipal> = (_params, principal, self) => {
	if (principal.kind !== "person") {
		return constant(deny("roam-api: only a signed-in Pi owner may manage API keys"));
	}
	const hasSignIn = principal.signIn !== undefined;
	const access = self.get(OwnerAccess, { callerKey: callerKey(principal) });
	return self.derive(
		[access.owner],
		([isOwner]): Admission<ManagerAdmission> =>
			allow({
				isOwnerWithSignIn: isOwner === true && hasSignIn,
				person: principal.person,
				personName: principal.name,
			}),
	);
};

export default defineFacet((host) => {
	serveKeyStore(host);

	// Seeded singleton thing so `API (v1)` appears directly inside Global Settings.
	thingServer(host, ApiSettingsKind, {
		implement: () => ({}),
	});

	host.serve(
		ApiKeyManager,
		(_params, _principal, admitted, self) => {
			const store = self.get(ApiKeyStore, {});
			return {
				keys: store.keys,
				audit: store.audit,
				canManage: constant(admitted.isOwnerWithSignIn),
				basePath: constant(V1_BASE_PATH),

				create: async (args, ctx) => {
					const ownerInfo = requireRealOwnerSignIn(admitted);
					return await store.create(
						{
							name: args.name,
							scopes: args.scopes,
							...(args.expiresInDays !== undefined ? { expiresInDays: args.expiresInDays } : {}),
							ownerPerson: ownerInfo.person,
							ownerName: ownerInfo.name,
						},
						ctx,
					);
				},
				updateScopes: async (args, ctx) => {
					requireRealOwnerSignIn(admitted);
					return await store.updateScopes(args, ctx);
				},
				revoke: async (args, ctx) => {
					requireRealOwnerSignIn(admitted);
					return await store.revoke(args, ctx);
				},
				remove: async (args, ctx) => {
					requireRealOwnerSignIn(admitted);
					return await store.remove(args, ctx);
				},
			};
		},
		{ admit: keyManagerAccess },
	);

	contribute(host, roamApiPlugin.id("http-v1"), (self) => {
		const runtimeReg = self.registry(ServerRuntime);
		const keyStore = self.get(ApiKeyStore, {});
		const handler = createV1HttpHandler({
			getRuntime: () => runtimeReg.value,
			getKeyStore: () => keyStore,
			basePath: V1_BASE_PATH,
		});

		const routeOpts = { public: true as const, handler };
		self.contribute(Http, {
			routes: {
				[`GET ${V1_WILDCARD}`]: routeOpts,
				[`POST ${V1_WILDCARD}`]: routeOpts,
				[`PUT ${V1_WILDCARD}`]: routeOpts,
				[`PATCH ${V1_WILDCARD}`]: routeOpts,
				[`DELETE ${V1_WILDCARD}`]: routeOpts,
			},
		});
	});
});
