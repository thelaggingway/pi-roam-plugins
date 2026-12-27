// Key storage, constant-time SHA-256 verification, per-key rate limiting, and redacted audit ring buffer.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
	arr,
	bool,
	type Context,
	type Ctx,
	callerKeyOf,
	EpochMs,
	epochNow,
	epochOf,
	type FacetHost,
	forbidden,
	int,
	invalid,
	json,
	method,
	nul,
	obj,
	opt,
	type PersonId,
	type PiRoamPrincipal,
	query,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { OwnerAccess } from "@earendil-works/pi-roam/v1/server";
import { type ApiAuditEntry, ApiKeyMetadata, type CreatedApiKey } from "./contract.ts";
import { roamApiPlugin } from "./plugin.ts";
import { SCOPE_SET } from "./scopes.ts";

const TOKEN_PREFIX = "piroam";
const DUMMY_DIGEST = createHash("sha256").update("piroam-dummy-constant-time-pad").digest();
const MAX_AUDIT_ENTRIES = 80;

const StoredKeyRecord = obj({
	id: str(),
	name: str(),
	hint: str(),
	sha256Hex: str(),
	scopes: arr(str()),
	ownerPerson: str(),
	ownerName: str(),
	createdAt: EpochMs,
	expiresAt: union([EpochMs, nul()]),
	revokedAt: union([EpochMs, nul()]),
	lastUsedAt: union([EpochMs, nul()]),
	useCount: int(),
});

type StoredKeyRecord = {
	readonly id: string;
	readonly name: string;
	readonly hint: string;
	readonly sha256Hex: string;
	readonly scopes: readonly string[];
	readonly ownerPerson: string;
	readonly ownerName: string;
	readonly createdAt: EpochMs;
	readonly expiresAt: EpochMs | null;
	readonly revokedAt: EpochMs | null;
	readonly lastUsedAt: EpochMs | null;
	readonly useCount: number;
};

const KeysTable = roamApiPlugin.table("keys", {
	version: 1,
	columns: {
		id: str(),
		data: json(StoredKeyRecord, { version: 1 }),
	},
	key: ["id"],
});

export type VerifiedKey = {
	readonly id: string;
	readonly scopes: ReadonlySet<string>;
	readonly ownerPerson: PersonId;
	readonly ownerName: string;
};

export const ApiKeyStore = roamApiPlugin.local("key-store", {
	version: 1,
	params: {},
	members: {
		keys: arr(ApiKeyMetadata),
		audit: arr(
			obj({
				at: EpochMs,
				requestId: str(),
				keyId: str(),
				method: str(),
				path: str(),
				status: int(),
				durationMs: int(),
			}),
		),
		create: method(
			obj({
				name: str(),
				scopes: arr(str()),
				expiresInDays: opt(int()),
				ownerPerson: str(),
				ownerName: str(),
			}),
			obj({ key: ApiKeyMetadata, plaintextToken: str() }),
		),
		updateScopes: method(obj({ id: str(), scopes: arr(str()) }), ApiKeyMetadata),
		revoke: method(obj({ id: str() }), ApiKeyMetadata),
		remove: method(obj({ id: str() }), bool()),
		verifyBearer: method(
			obj({ token: str() }),
			union([
				obj({
					ok: bool(),
					code: str(),
					id: str(),
					scopes: arr(str()),
					ownerPerson: str(),
					ownerName: str(),
				}),
			]),
		),
		recordAudit: method(
			obj({
				requestId: str(),
				keyId: str(),
				method: str(),
				path: str(),
				status: int(),
				durationMs: int(),
			}),
			bool(),
		),
	},
});

function sha256Buffer(raw: string): Buffer {
	return createHash("sha256").update(raw, "utf8").digest();
}

function toPublicMeta(rec: StoredKeyRecord): ApiKeyMetadata {
	return {
		id: rec.id,
		name: rec.name,
		hint: rec.hint,
		scopes: [...rec.scopes],
		ownerPerson: rec.ownerPerson as PersonId,
		ownerName: rec.ownerName,
		createdAt: rec.createdAt,
		expiresAt: rec.expiresAt,
		revokedAt: rec.revokedAt,
		lastUsedAt: rec.lastUsedAt,
		useCount: rec.useCount,
	};
}

export function validateScopes(scopes: readonly string[]): string[] {
	const cleaned = [...new Set(scopes.map((s) => s.trim()).filter(Boolean))];
	if (cleaned.length === 0) throw invalid("args", "roam-api: at least one valid scope is required");
	for (const s of cleaned) {
		if (!SCOPE_SET.has(s)) throw invalid("args", `roam-api: unknown scope "${s}"`);
	}
	return cleaned;
}

/** Parses `piroam_<publicId>_<secret>` strictly; returns null on malformed tokens. */
export function parseApiToken(token: string): { readonly publicId: string; readonly full: string } | null {
	const trimmed = token.trim();
	if (trimmed.length < 32 || trimmed.length > 200) return null;
	const match = /^piroam_([a-f0-9]{12})_([A-Za-z0-9_-]{32,128})$/.exec(trimmed);
	if (!match?.[1]) return null;
	return { publicId: match[1], full: trimmed };
}

/** Simple sliding-window per-key rate limiter (120 reads/min, 30 mutations/min). */
export class KeyRateLimiter {
	readonly #buckets = new Map<string, number[]>();

	check(
		keyId: string,
		isMutation: boolean,
		nowMs = Date.now(),
	): { readonly allowed: boolean; readonly retryAfterSec: number } {
		const limit = isMutation ? 30 : 120;
		const windowMs = 60_000;
		const bucketKey = `${keyId}:${isMutation ? "w" : "r"}`;
		const list = (this.#buckets.get(bucketKey) ?? []).filter((ts) => nowMs - ts < windowMs);
		if (list.length >= limit) {
			const oldest = list[0] ?? nowMs;
			const retryAfterSec = Math.max(1, Math.ceil((windowMs - (nowMs - oldest)) / 1000));
			this.#buckets.set(bucketKey, list);
			return { allowed: false, retryAfterSec };
		}
		list.push(nowMs);
		this.#buckets.set(bucketKey, list);
		return { allowed: true, retryAfterSec: 0 };
	}
}

export function serveKeyStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ApiKeyStore, (_params, self) => {
		const table = self.table(KeysTable);
		const recordsWatch = self.writable<readonly StoredKeyRecord[]>([]);
		const auditWatch = self.writable<readonly ApiAuditEntry[]>([]);

		const saveRecord = async (rec: StoredKeyRecord, ctx: Context): Promise<StoredKeyRecord> => {
			await self.tx((tx) => tx.put(table, { id: rec.id, data: { ...rec, scopes: [...rec.scopes] } }), ctx);
			const next = [...recordsWatch.value.filter((r) => r.id !== rec.id), rec].sort(
				(a, b) => b.createdAt - a.createdAt,
			);
			recordsWatch.set(next);
			return rec;
		};

		self.open(
			async (ctx) => {
				const page = await self.tx((tx) => tx.page(table, query(KeysTable), 500), ctx);
				const loaded = page.items.map((r) => r.data as StoredKeyRecord).sort((a, b) => b.createdAt - a.createdAt);
				recordsWatch.set(loaded);
			},
			() => {},
		);

		return {
			keys: self.derive([recordsWatch], ([rows]) => rows.map(toPublicMeta)),
			audit: self.derive([auditWatch], ([rows]) => [...rows]),

			create: async ({ name, scopes, expiresInDays, ownerPerson, ownerName }, ctx): Promise<CreatedApiKey> => {
				const cleanName = name.trim();
				if (!cleanName) throw invalid("args", "roam-api: key name is required");
				const validScopes = validateScopes(scopes);

				const publicId = randomBytes(6).toString("hex"); // 12 hex chars
				const secret = randomBytes(32).toString("base64url");
				const plaintextToken = `${TOKEN_PREFIX}_${publicId}_${secret}`;
				const sha256Hex = sha256Buffer(plaintextToken).toString("hex");
				const hint = `${TOKEN_PREFIX}_${publicId}_…${secret.slice(-4)}`;
				const now = Date.now();
				const expiresAt = expiresInDays !== undefined ? epochOf(now + expiresInDays * 86_400_000) : null;

				const rec: StoredKeyRecord = {
					id: publicId,
					name: cleanName,
					hint,
					sha256Hex,
					scopes: validScopes,
					ownerPerson,
					ownerName: ownerName || "Owner",
					createdAt: epochOf(now),
					expiresAt,
					revokedAt: null,
					lastUsedAt: null,
					useCount: 0,
				};
				await saveRecord(rec, ctx);
				return { key: toPublicMeta(rec), plaintextToken };
			},

			updateScopes: async ({ id, scopes }, ctx) => {
				const cur = recordsWatch.value.find((r) => r.id === id);
				if (!cur) throw invalid("args", `roam-api: unknown key "${id}"`);
				if (cur.revokedAt !== null) throw invalid("args", "roam-api: cannot edit a revoked key");
				const validScopes = validateScopes(scopes);
				const next = await saveRecord({ ...cur, scopes: validScopes }, ctx);
				return toPublicMeta(next);
			},

			revoke: async ({ id }, ctx) => {
				const cur = recordsWatch.value.find((r) => r.id === id);
				if (!cur) throw invalid("args", `roam-api: unknown key "${id}"`);
				const next = await saveRecord({ ...cur, revokedAt: cur.revokedAt ?? epochNow() }, ctx);
				return toPublicMeta(next);
			},

			remove: async ({ id }, ctx) => {
				await self.tx((tx) => tx.delete(table, { id }), ctx);
				recordsWatch.set(recordsWatch.value.filter((r) => r.id !== id));
				return true;
			},

			verifyBearer: async ({ token }, ctx: Ctx<PiRoamPrincipal>) => {
				const parsed = parseApiToken(token);
				const candidateDigest = sha256Buffer(token.trim());
				const found = parsed ? recordsWatch.value.find((r) => r.id === parsed.publicId) : undefined;
				const storedDigest = found ? Buffer.from(found.sha256Hex, "hex") : DUMMY_DIGEST;
				const match =
					storedDigest.length === candidateDigest.length && timingSafeEqual(storedDigest, candidateDigest);

				if (!parsed || !found || !match) {
					return { ok: false, code: "invalid_token", id: "", scopes: [], ownerPerson: "", ownerName: "" };
				}
				if (found.revokedAt !== null) {
					return { ok: false, code: "revoked_token", id: found.id, scopes: [], ownerPerson: "", ownerName: "" };
				}
				if (found.expiresAt !== null && found.expiresAt <= Date.now()) {
					return { ok: false, code: "expired_token", id: found.id, scopes: [], ownerPerson: "", ownerName: "" };
				}

				// Verify the issuing person is STILL a current owner of this Pi!
				const access = await ctx.get(OwnerAccess, {
					callerKey: callerKeyOf({ kind: "person", person: found.ownerPerson as PersonId }),
				});
				let stillOwner = false;
				try {
					stillOwner = access.owner.value === true;
				} finally {
					access.release();
				}
				if (!stillOwner) {
					return { ok: false, code: "owner_revoked", id: found.id, scopes: [], ownerPerson: "", ownerName: "" };
				}

				// Re-check row inside a transaction so a concurrent revoke(), remove(), or updateScopes()
				// is never overwritten by a stale snapshot captured before the OwnerAccess await.
				const committed = await self.tx(async (tx) => {
					const freshRow = await tx.get(table, { id: found.id });
					if (!freshRow) return { status: "missing" as const };
					const fresh = freshRow.data as StoredKeyRecord;
					if (fresh.revokedAt !== null) return { status: "revoked" as const };
					if (fresh.expiresAt !== null && fresh.expiresAt <= Date.now()) return { status: "expired" as const };
					const updated: StoredKeyRecord = {
						...fresh,
						lastUsedAt: epochNow(),
						useCount: fresh.useCount + 1,
					};
					tx.put(table, { id: updated.id, data: { ...updated, scopes: [...updated.scopes] } });
					return { status: "ok" as const, record: updated };
				}, ctx);

				if (committed.status === "missing") {
					return { ok: false, code: "invalid_token", id: "", scopes: [], ownerPerson: "", ownerName: "" };
				}
				if (committed.status === "revoked") {
					return { ok: false, code: "revoked_token", id: found.id, scopes: [], ownerPerson: "", ownerName: "" };
				}
				if (committed.status === "expired") {
					return { ok: false, code: "expired_token", id: found.id, scopes: [], ownerPerson: "", ownerName: "" };
				}

				const next = [...recordsWatch.value.filter((r) => r.id !== committed.record.id), committed.record].sort(
					(a, b) => b.createdAt - a.createdAt,
				);
				recordsWatch.set(next);

				return {
					ok: true,
					code: "ok",
					id: committed.record.id,
					scopes: [...committed.record.scopes],
					ownerPerson: committed.record.ownerPerson,
					ownerName: committed.record.ownerName,
				};
			},

			recordAudit: async (entry) => {
				const next: ApiAuditEntry = { ...entry, at: epochNow() };
				auditWatch.set([next, ...auditWatch.value].slice(0, MAX_AUDIT_ENTRIES));
				return true;
			},
		};
	});
}

export function requireRealOwnerSignIn(admitted: {
	readonly isOwnerWithSignIn: boolean;
	readonly person?: PersonId;
	readonly personName?: string;
}): { readonly person: PersonId; readonly name: string } {
	if (!admitted.isOwnerWithSignIn || !admitted.person) {
		throw forbidden("roam-api: API keys may only be managed by a signed-in Pi owner in the web UI");
	}
	return { person: admitted.person, name: admitted.personName || "Owner" };
}
