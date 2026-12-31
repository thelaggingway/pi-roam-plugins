// Bifrost Gateway server facet: CredentialFlow + Secrets vault + live `/models` discovery + ModelDefinitions.

import {
	allow,
	arr,
	BACKGROUND_CONTEXT,
	bool,
	type Context,
	constant,
	defineFacet,
	deny,
	EpochMs,
	epochOf,
	int,
	invalid,
	json,
	method,
	NO_TIME,
	nul,
	num,
	obj,
	oneOf,
	type PersonId,
	PluginError,
	query,
	str,
	ThingId,
	type Tx,
	union,
} from "@earendil-works/pi-roam/v1";
import { AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	COMPATIBLE_APIS,
	DEFAULT_PROMPT_CACHE,
	type ModelCatalog,
	ModelId,
	type ModelProviderInfo,
	type ModelsRefreshedAt,
	PromptCache,
	type ProviderId,
	ProviderTypeId,
	type RequestAuth,
} from "@earendil-works/pi-roam/v1/providers";
import { callerKey, OwnerAccess, thingServer } from "@earendil-works/pi-roam/v1/server";
import { CredentialFlows, saveSignInCredential } from "@earendil-works/pi-roam/v1/server/auth";
import { ModelDefinitions, ModelRows, modelRows, setPromptCache } from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets, valueUnavailable, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	BIFROST_PROVIDER,
	BIFROST_PROVIDER_NAME,
	BifrostConfigView,
	type BifrostEffortEntry,
	BifrostKind,
	BifrostManager,
} from "./contract.ts";
import { messages } from "./messages.ts";
import {
	type BifrostDiscoveredModel,
	fetchBifrostModels,
	hostLabelOf,
	normalizeBaseUrl,
	scrubBifrostError,
	toModelInfo,
	toPiAiModel,
} from "./models.ts";
import { bifrostPlugin } from "./plugin.ts";
import {
	buildUnifiedSnapshot,
	buildUsageSnapshot,
	type GatewaySnapshotInput,
	readLocalCapabilities,
	reconcileLocalSync,
} from "./snapshot.server.ts";

const BIFROST_FLOW = flowOf(BifrostKind);
const SECRET_API_KEY = "api_key";

const StoredModelSchema = obj({
	id: ModelId,
	name: str(),
	api: oneOf(...COMPATIBLE_APIS),
	provider: ProviderTypeId,
	baseUrl: str(),
	reasoning: bool(),
	efforts: arr(str()),
	input: arr(oneOf("text", "image")),
	cost: obj({
		input: num(),
		output: num(),
		cacheRead: num(),
		cacheWrite: num(),
	}),
	contextWindow: num(),
	maxTokens: num(),
});

const Gateways = bifrostPlugin.table("gateways", {
	version: 1,
	columns: {
		thing: ThingId,
		baseUrl: str(),
		token: str(),
		status: str(),
		models: json(arr(StoredModelSchema), { version: 1 }),
		skippedCount: int(),
		refreshedAt: EpochMs,
		lastCheckedAt: EpochMs,
		lastError: str(),
	},
	key: ["thing"],
});

type GatewayRow = {
	readonly thing: ThingId;
	readonly baseUrl: string;
	readonly token: string;
	readonly status: string;
	readonly models: readonly BifrostDiscoveredModel[];
	readonly skippedCount: number;
	readonly refreshedAt: EpochMs;
	readonly lastCheckedAt: EpochMs;
	readonly lastError: string;
};

const PromptCacheValue = bifrostPlugin.thingValue(BifrostKind, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

const GatewayStore = bifrostPlugin.local("gateway-store", {
	version: 2,
	params: {},
	members: {
		ensureLoaded: method(obj({ thing: ThingId }), nul()),
		ensureAllLoaded: method(obj({}), nul()),
		refreshAll: method(obj({}), int()),
		create: method(obj({ thing: ThingId, baseUrl: str(), person: str(), attempt: AttemptId }), BifrostConfigView),
		setBaseUrl: method(obj({ thing: ThingId, baseUrl: str() }), BifrostConfigView),
		replaceKey: method(obj({ thing: ThingId, person: str(), attempt: AttemptId }), nul()),
		refresh: method(obj({ thing: ThingId }), BifrostConfigView),
		authorize: method(obj({ thing: ThingId }), obj({ apiKey: str(), baseUrl: str() })),
		definition: method(obj({ thing: ThingId, model: str() }), union([StoredModelSchema, nul()])),
		remove: method(obj({ thing: ThingId }), nul()),
	},
});

const GatewayModelRows = bifrostPlugin.local("model-rows", {
	version: 1,
	params: { thing: ThingId },
	members: { rows: ModelRows },
});

type PersonCaller = { readonly kind: string; readonly person?: PersonId };

function personOf(caller: PersonCaller): PersonId {
	if (caller.kind !== "person" || !caller.person) {
		throw invalid("args", "bifrost: a signed-in person is required to configure credentials");
	}
	return caller.person;
}

const UTF8_DECODER = new TextDecoder();

function decodeKey(raw: unknown): string {
	let value: unknown = raw;
	if (value instanceof Uint8Array) {
		const text = UTF8_DECODER.decode(value).trim();
		try {
			value = JSON.parse(text);
		} catch {
			return text;
		}
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (trimmed.startsWith("{")) {
			try {
				const parsed = JSON.parse(trimmed) as Record<string, unknown>;
				if (typeof parsed.key === "string") return parsed.key;
			} catch {
				// Fall through to raw key string.
			}
		}
		return value;
	}
	if (value !== null && typeof value === "object" && !Array.isArray(value)) {
		const key = (value as Record<string, unknown>).key;
		if (typeof key === "string") return key;
	}
	throw new Error("Stored Bifrost credential is unreadable; sign in again.");
}

function configOf(row: GatewayRow | undefined): BifrostConfigView {
	if (!row) {
		return { baseUrl: "", modelCount: 0, skippedCount: 0, lastError: null, lastCheckedAt: null };
	}
	return {
		baseUrl: row.baseUrl,
		modelCount: row.models.length,
		skippedCount: row.skippedCount,
		lastError: row.lastError || null,
		lastCheckedAt: row.lastCheckedAt === NO_TIME ? null : row.lastCheckedAt,
	};
}

function infoOf(row: GatewayRow | undefined): ModelProviderInfo {
	const catalog: ModelCatalog =
		row && row.models.length === 0 && row.lastError
			? {
					kind: "failed",
					message: messages.message("catalogFailed"),
					details: row.lastError,
				}
			: { kind: "listed" };
	return {
		providerType: BIFROST_PROVIDER,
		providerName: BIFROST_PROVIDER_NAME,
		method: "api_key",
		status: row?.status === "signedIn" ? "signedIn" : "signInAgain",
		catalog,
	};
}

function refreshedAtOf(row: GatewayRow | undefined): ModelsRefreshedAt {
	if (!row || row.refreshedAt === NO_TIME) return { kind: "never" };
	return { kind: "refreshed", at: row.refreshedAt };
}

function effortsOf(row: GatewayRow | undefined): BifrostEffortEntry[] {
	if (!row) return [];
	return row.models.filter((m) => m.efforts.length > 0).map((m) => ({ model: m.id, levels: [...m.efforts] }));
}

function assertValidBaseUrl(raw: string): string {
	try {
		return normalizeBaseUrl(raw);
	} catch (error) {
		throw invalid("args", error instanceof Error ? error.message : String(error));
	}
}

export default defineFacet((host, self) => {
	self.contribute(CredentialFlows, [
		{
			flow: BIFROST_FLOW,
			methods: [{ method: SECRET_API_KEY, label: messages.message("apiKeyLabel") }],
			failures: "own",
			run: async (interaction) => {
				const key = await interaction.prompt({
					type: "secret",
					message: "Bifrost API key / Virtual Key (sk-bf-... or gateway key)",
				});
				return { type: "api_key", key };
			},
		},
	]);

	const rowsByThing = new Map<ThingId, GatewayRow | undefined>();
	const listeners = new Map<ThingId, Set<() => void>>();

	const notifyThing = (thing: ThingId) => {
		const set = listeners.get(thing);
		if (!set) return;
		for (const fn of set) fn();
	};

	const setSnapshot = (thing: ThingId, row: GatewayRow | undefined) => {
		rowsByThing.set(thing, row);
		notifyThing(thing);
	};

	const inflightRefresh = new Map<ThingId, Promise<BifrostConfigView>>();

	host.serve(GatewayStore, (_params, object) => {
		const table = object.table(Gateways);
		const secrets = object.get(Secrets, {});

		const readRow = async (thing: ThingId, tx: Tx): Promise<GatewayRow | undefined> => {
			const raw = await tx.get(table, { thing });
			return raw as unknown as GatewayRow | undefined;
		};

		const loadRow = (thing: ThingId, ctx: Context) => object.tx((tx) => readRow(thing, tx), ctx);

		const AUTO_REFRESH_TTL_MS = 6 * 60 * 60 * 1000;
		const AUTO_REFRESH_CHECK_MS = 30 * 60 * 1000;
		let refreshTimer: ReturnType<typeof setInterval> | undefined;

		object.open(
			async (ctx) => {
				for await (const raw of table.rows(query(Gateways), ctx)) {
					const row = raw as GatewayRow;
					rowsByThing.set(row.thing, row);
					notifyThing(row.thing);
					if (row.token) {
						await secrets.keepOnly({ thing: row.thing, tokens: [row.token] }, ctx).catch(() => {});
					}
				}
				const sweepStale = () => {
					const now = Date.now();
					for (const row of rowsByThing.values()) {
						if (!row || row.status !== "signedIn" || !row.baseUrl) continue;
						const stale = row.refreshedAt === NO_TIME || now - row.refreshedAt >= AUTO_REFRESH_TTL_MS;
						if (stale) {
							void doRefresh(row.thing, BACKGROUND_CONTEXT, false).catch(() => {});
						}
					}
				};
				refreshTimer = setInterval(sweepStale, AUTO_REFRESH_CHECK_MS);
				refreshTimer.unref();
			},
			() => {
				if (refreshTimer !== undefined) {
					clearInterval(refreshTimer);
					refreshTimer = undefined;
				}
			},
		);

		const readKey = async (row: GatewayRow, ctx: Context): Promise<string> => {
			if (!row.token) {
				throw new PluginError(bifrostPlugin.id("sign-in-required"), "Bifrost gateway needs an API key.");
			}
			try {
				return await withSecret(secrets, { thing: row.thing, token: row.token }, decodeKey, ctx);
			} catch (error) {
				if (valueUnavailable(error)) {
					await object.tx(async (tx) => {
						const cur = await readRow(row.thing, tx);
						if (!cur || cur.token !== row.token) return;
						const next: GatewayRow = { ...cur, status: "signInAgain" };
						tx.put(table, next as unknown as Parameters<typeof tx.put>[1]);
						setSnapshot(row.thing, next);
					}, BACKGROUND_CONTEXT);
					throw new PluginError(
						bifrostPlugin.id("sign-in-required"),
						"Stored Bifrost API key is unavailable; sign in again.",
					);
				}
				throw error;
			}
		};

		const doRefresh = async (thing: ThingId, ctx: Context, throwOnError: boolean): Promise<BifrostConfigView> => {
			const existing = inflightRefresh.get(thing);
			if (existing) return existing;

			const run = (async () => {
				const row = await loadRow(thing, ctx);
				if (!row) throw invalid("args", `bifrost: gateway ${thing} not found`);
				const key = await readKey(row, ctx);
				const now = epochOf(Date.now());
				try {
					const parsed = await fetchBifrostModels(row.baseUrl, key, BIFROST_PROVIDER);
					const updated = await object.tx(async (tx) => {
						const cur = await readRow(thing, tx);
						if (!cur) return undefined;
						if (cur.baseUrl !== row.baseUrl || cur.token !== row.token) return cur;
						const next: GatewayRow = {
							...cur,
							status: "signedIn",
							models: parsed.models,
							skippedCount: parsed.skippedCount,
							refreshedAt: now,
							lastCheckedAt: now,
							lastError: "",
						};
						tx.put(table, next as unknown as Parameters<typeof tx.put>[1]);
						return next;
					}, ctx);
					if (updated) setSnapshot(thing, updated);
					return configOf(updated);
				} catch (error) {
					const message = scrubBifrostError(error instanceof Error ? error.message : String(error));
					const updated = await object.tx(async (tx) => {
						const cur = await readRow(thing, tx);
						if (!cur) return undefined;
						const next: GatewayRow = {
							...cur,
							lastCheckedAt: now,
							lastError: message,
						};
						tx.put(table, next as unknown as Parameters<typeof tx.put>[1]);
						return next;
					}, ctx);
					if (updated) setSnapshot(thing, updated);
					if (throwOnError) {
						throw new PluginError(bifrostPlugin.id("refresh-failed"), message);
					}
					return configOf(updated);
				}
			})();

			inflightRefresh.set(thing, run);
			try {
				return await run;
			} finally {
				if (inflightRefresh.get(thing) === run) inflightRefresh.delete(thing);
			}
		};

		return {
			ensureLoaded: async ({ thing }, ctx) => {
				if (!rowsByThing.has(thing)) {
					const row = await loadRow(thing, ctx);
					if (row) setSnapshot(thing, row);
				}
				return null;
			},

			ensureAllLoaded: async () => null,

			refreshAll: async (_args, ctx) => {
				const targets = [...rowsByThing.values()].filter(
					(row): row is GatewayRow => row !== undefined && row.status === "signedIn" && Boolean(row.baseUrl),
				);
				await Promise.all(targets.map((row) => doRefresh(row.thing, ctx, false).catch(() => {})));
				return targets.length;
			},

			create: async ({ thing, baseUrl, person, attempt }, ctx) => {
				const normalized = assertValidBaseUrl(baseUrl);
				const { token } = await saveSignInCredential(
					{ person: person as PersonId, attempt, flow: BIFROST_FLOW, thing, binding: "unbound" },
					async (credential) => ({ value: credential, metadata: null }),
					ctx,
				);
				const initial: GatewayRow = {
					thing,
					baseUrl: normalized,
					token,
					status: "signedIn",
					models: [],
					skippedCount: 0,
					refreshedAt: NO_TIME,
					lastCheckedAt: NO_TIME,
					lastError: "",
				};
				await object.tx(async (tx) => {
					tx.put(table, initial as unknown as Parameters<typeof tx.put>[1]);
				}, ctx);
				setSnapshot(thing, initial);
				await secrets.keepOnly({ thing, tokens: [token] }, ctx).catch(() => {});
				return await doRefresh(thing, ctx, false);
			},

			setBaseUrl: async ({ thing, baseUrl }, ctx) => {
				const normalized = assertValidBaseUrl(baseUrl);
				const updated = await object.tx(async (tx) => {
					const cur = await readRow(thing, tx);
					if (!cur) throw invalid("args", `bifrost: gateway ${thing} not found`);
					const next: GatewayRow = {
						...cur,
						baseUrl: normalized,
						models: cur.baseUrl === normalized ? cur.models : [],
						lastError: "",
					};
					tx.put(table, next as unknown as Parameters<typeof tx.put>[1]);
					return next;
				}, ctx);
				setSnapshot(thing, updated);
				return await doRefresh(thing, ctx, false);
			},

			replaceKey: async ({ thing, person, attempt }, ctx) => {
				const existing = await loadRow(thing, ctx);
				if (!existing) throw invalid("args", `bifrost: gateway ${thing} not found`);
				const { token } = await saveSignInCredential(
					{ person: person as PersonId, attempt, flow: BIFROST_FLOW, thing, binding: "unbound" },
					async (credential) => ({ value: credential, metadata: null }),
					ctx,
				);
				const updated = await object.tx(async (tx) => {
					const cur = await readRow(thing, tx);
					if (!cur) return undefined;
					const next: GatewayRow = { ...cur, token, status: "signedIn", lastError: "" };
					tx.put(table, next as unknown as Parameters<typeof tx.put>[1]);
					return next;
				}, ctx);
				if (updated) setSnapshot(thing, updated);
				await secrets.keepOnly({ thing, tokens: [token] }, ctx).catch(() => {});
				await doRefresh(thing, ctx, false);
				return null;
			},

			refresh: async ({ thing }, ctx) => await doRefresh(thing, ctx, true),

			authorize: async ({ thing }, ctx) => {
				const row = await loadRow(thing, ctx);
				if (!row) throw invalid("args", `bifrost: gateway ${thing} not found`);
				const apiKey = await readKey(row, ctx);
				return { apiKey, baseUrl: row.baseUrl };
			},

			definition: async ({ thing, model }, ctx) => {
				const row = rowsByThing.get(thing) ?? (await loadRow(thing, ctx));
				if (!row) return null;
				const found = row.models.find((m) => m.id === model);
				return (found ?? null) as unknown as null;
			},

			remove: async ({ thing }, ctx) => {
				await object.tx(async (tx) => {
					tx.delete(table, { thing });
				}, ctx);
				rowsByThing.delete(thing);
				notifyThing(thing);
				await secrets.keepOnly({ thing }, ctx).catch(() => {});
				return null;
			},
		};
	});

	host.serve(GatewayModelRows, ({ thing }, object) => {
		const store = object.get(GatewayStore, {});
		const revision = object.writable(0);
		const bump = () => revision.set(revision.value + 1);
		let set = listeners.get(thing);
		if (!set) {
			set = new Set();
			listeners.set(thing, set);
		}
		set.add(bump);
		object.open(
			async (ctx) => {
				await store.ensureLoaded({ thing }, ctx);
				bump();
			},
			() => {
				listeners.get(thing)?.delete(bump);
			},
		);
		const infos = object.derive([revision], () => (rowsByThing.get(thing)?.models ?? []).map(toModelInfo));
		return { rows: modelRows(object, infos) };
	});

	thingServer(host, BifrostKind, {
		values: [PromptCacheValue],
		implement: ({ thing, caller, self: object }) => {
			const store = object.get(GatewayStore, {});
			const promptCache = PromptCacheValue.at(object, thing);
			const revision = object.writable(0);
			const bump = () => revision.set(revision.value + 1);

			let set = listeners.get(thing);
			if (!set) {
				set = new Set();
				listeners.set(thing, set);
			}
			set.add(bump);
			object.open(
				async (ctx) => {
					await store.ensureLoaded({ thing }, ctx);
					bump();
				},
				() => {
					listeners.get(thing)?.delete(bump);
				},
			);

			return {
				info: object.derive([revision], () => infoOf(rowsByThing.get(thing))),
				models: object.list("models", object.get(GatewayModelRows, { thing }).rows).value,
				modelsRefreshedAt: object.derive([revision], () => refreshedAtOf(rowsByThing.get(thing))),
				promptCache: promptCache.value,
				config: () => object.derive([revision], () => configOf(rowsByThing.get(thing))),
				efforts: object.derive([revision], () => effortsOf(rowsByThing.get(thing))),
				authorize: async (_args, ctx): Promise<RequestAuth> => {
					const { apiKey, baseUrl } = await store.authorize({ thing }, ctx);
					const trimmed = apiKey.trim();
					return {
						auth: {
							...(trimmed ? { apiKey: trimmed, headers: { "x-bf-vk": trimmed } } : {}),
							baseUrl,
						},
					};
				},
				signInAgain: async ({ attempt }, ctx) => {
					await store.replaceKey({ thing, person: personOf(caller), attempt }, ctx);
					return null;
				},
				refreshModels: async (_args, ctx) => {
					await store.refresh({ thing }, ctx);
					return null;
				},
				setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
				setBaseUrl: async ({ baseUrl }, ctx) => await store.setBaseUrl({ thing, baseUrl }, ctx),
			};
		},
		making: async ({ thing, input, by }, ctx) => {
			await (await ctx.get(GatewayStore, {})).create(
				{ thing, baseUrl: input.baseUrl, person: personOf(by), attempt: input.attempt },
				ctx,
			);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(GatewayStore, {})).remove({ thing }, ctx);
		},
	});

	host.serve(
		BifrostManager,
		() => ({
			available: constant(true),
			snapshot: async (_args, ctx) => {
				const store = await ctx.get(GatewayStore, {});
				try {
					await store.ensureAllLoaded({}, ctx);
				} finally {
					store.release();
				}
				const inputs: GatewaySnapshotInput[] = [...rowsByThing.values()].filter(
					(row): row is GatewayRow => row !== undefined,
				);
				return JSON.stringify(await buildUnifiedSnapshot(inputs));
			},
			usage: async (_args, ctx) => {
				const store = await ctx.get(GatewayStore, {});
				const targets: {
					readonly id: string;
					readonly label: string;
					readonly baseUrl: string;
					readonly vk: string;
				}[] = [];
				try {
					await store.ensureAllLoaded({}, ctx);
					for (const row of rowsByThing.values()) {
						if (!row || row.status !== "signedIn" || !row.baseUrl || !row.token) continue;
						try {
							const auth = await store.authorize({ thing: row.thing }, ctx);
							const vk = auth.apiKey.trim();
							if (vk) {
								targets.push({
									id: row.thing,
									label: hostLabelOf(row.baseUrl) ?? row.baseUrl,
									baseUrl: row.baseUrl,
									vk,
								});
							}
						} catch {
							// Skip gateways whose key cannot be decrypted right now
						}
					}
				} finally {
					store.release();
				}
				return JSON.stringify(await buildUsageSnapshot(targets));
			},
			refreshAll: async (_args, ctx) => {
				const store = await ctx.get(GatewayStore, {});
				try {
					return await store.refreshAll({}, ctx);
				} finally {
					store.release();
				}
			},
			reconcile: async () => await reconcileLocalSync(),
			localEfforts: async () => await readLocalCapabilities(),
		}),
		{
			admit: (_params, principal, object) => {
				if (principal.kind !== "person") return constant(deny("Only the Pi owner can inspect Bifrost Manager."));
				const access = object.get(OwnerAccess, { callerKey: callerKey(principal) });
				return object.derive([access.owner], ([owner]) =>
					owner === true ? allow({}) : deny("Only the Pi owner can inspect Bifrost Manager."),
				);
			},
		},
	);

	self.contribute(ModelDefinitions, [
		{
			kind: BifrostKind.name,
			definition: async (provider: ProviderId, model, ctx) => {
				const found = (await (
					await ctx.get(GatewayStore, {})
				).definition({ thing: provider, model }, ctx)) as BifrostDiscoveredModel | null;
				return found ? toPiAiModel(found) : undefined;
			},
		},
	]);
});
