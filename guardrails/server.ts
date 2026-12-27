// Server facet for `guardrails`:
// - Persists custom reusable presets + per-session guardrail policies (OFF by default).
// - Owner can configure presets and unlock/modify any thread's policy.
// - An owner's exclusive parent agent can enforce & lock guardrails onto child / InstaBox VM threads
//   (`guardrails__set_policy`), while a child thread CANNOT weaken or clear a `locked: true` policy on itself.

import {
	type Admission,
	type Admit,
	allow,
	arr,
	bool,
	type Context,
	type Ctx,
	callerKeyOf,
	constant,
	defineFacet,
	deny,
	forbidden,
	invalid,
	json,
	method,
	NO_THING,
	obj,
	type PiRoamPrincipal,
	query,
	SessionId,
	ShareList,
	str,
} from "@earendil-works/pi-roam/v1";
import { callerKey, OwnerAccess, SessionAccess, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	DEFAULT_SESSION_POLICY,
	GuardrailPreset,
	GuardrailRule,
	GuardrailsHub,
	SessionGuardrailPolicy,
	SessionGuardrails,
} from "./contract.ts";
import { guardrailsPlugin } from "./plugin.ts";
import { BUILTIN_PRESETS } from "./rules.ts";

const BUILTIN_IDS = new Set(BUILTIN_PRESETS.map((p) => p.id));

const CustomPresetsTable = guardrailsPlugin.table("presets", {
	version: 1,
	columns: {
		id: str(),
		name: str(),
		description: str(),
		rules: json(arr(GuardrailRule), { version: 1 }),
	},
	key: ["id"],
});

const SessionPoliciesTable = guardrailsPlugin.table("session-policies", {
	version: 1,
	columns: {
		session: SessionId,
		enabled: bool(),
		presetId: str(),
		customRules: json(arr(GuardrailRule), { version: 1 }),
		locked: bool(),
		setBy: str(),
	},
	key: ["session"],
});

const GuardrailsStore = guardrailsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		presets: arr(GuardrailPreset),
		savePreset: method(
			obj({
				id: str(),
				name: str(),
				description: str(),
				rules: arr(GuardrailRule),
			}),
			arr(GuardrailPreset),
		),
		deletePreset: method(obj({ id: str() }), arr(GuardrailPreset)),
		getPolicy: method(obj({ session: SessionId }), SessionGuardrailPolicy),
		savePolicy: method(obj({ session: SessionId, policy: SessionGuardrailPolicy }), SessionGuardrailPolicy),
		verifyExclusiveOwner: method(obj({ session: str() }), bool()),
	},
});

const SessionPolicyBoard = guardrailsPlugin.local("session-board", {
	version: 1,
	params: { session: SessionId },
	members: {
		policy: SessionGuardrailPolicy,
		put: method(SessionGuardrailPolicy, SessionGuardrailPolicy),
	},
});

async function requireExclusiveOwnerAgent(session: string, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const sid = session as SessionId;
	const kindRef = await ctx.get(WorkspaceKindOf, { workspace: sid });
	try {
		if (kindRef.kind.value !== SessionWorkspace.name) {
			throw forbidden("guardrails: only the Pi owner's exclusive sessions may manage guardrail policies");
		}
	} finally {
		kindRef.release();
	}
	const shares = await ctx.get(ShareList, { workspace: sid, thing: NO_THING });
	try {
		const watch = await shares.list.watch(ctx);
		try {
			const others = watch.value.rows.filter(({ party }) => party.kind !== "agent" || party.session !== sid);
			const sole = others[0];
			if (
				others.length === 1 &&
				sole?.rowHere &&
				sole.party.kind === "person" &&
				sole.by.kind === "system" &&
				(sole.by.as === "maker" || (sole.owner && sole.by.as === "owner"))
			) {
				const access = await ctx.get(OwnerAccess, {
					callerKey: callerKeyOf({ kind: "person", person: sole.party.person }),
				});
				try {
					if (access.owner.value) return;
				} finally {
					access.release();
				}
			}
		} finally {
			await watch.stop();
		}
	} finally {
		shares.release();
	}
	throw forbidden("guardrails: shared or non-owner sessions cannot set guardrail policies");
}

type HubAdmission = { readonly isOwner: boolean; readonly isWorker: boolean; readonly session?: string };

const hubAccess: Admit<typeof GuardrailsHub, PiRoamPrincipal> = (_params, principal, self) => {
	if (principal.kind === "server") return constant(allow({ isOwner: true, isWorker: false }));
	if (principal.kind === "worker") {
		return constant(allow({ isOwner: false, isWorker: true, session: principal.session }));
	}
	if (principal.kind === "person") {
		const access = self.get(OwnerAccess, { callerKey: callerKey(principal) });
		return self.derive(
			[access.owner],
			([isOwner]): Admission<HubAdmission> => allow({ isOwner: isOwner === true, isWorker: false }),
		);
	}
	return constant(deny("guardrails: unauthorized"));
};

const sessionAccess: Admit<typeof SessionGuardrails, PiRoamPrincipal> = ({ session }, principal, self) => {
	if (principal.kind === "server") return constant(allow({ canEdit: true }));
	if (principal.kind === "worker") {
		return constant(
			principal.session === session
				? allow({ canEdit: false })
				: deny("guardrails: worker may only watch its own session policy"),
		);
	}
	if (principal.kind === "person") {
		const { answer } = self.get(SessionAccess, { session, callerKey: callerKey(principal) });
		return self.derive(
			[answer],
			([given]): Admission<{ canEdit: boolean }> =>
				given === null
					? deny("guardrails: no access to this session")
					: allow({ canEdit: given.ticks.includes("configure") }),
		);
	}
	return constant(deny("guardrails: unauthorized"));
};

export default defineFacet((host) => {
	host.serve(GuardrailsStore, (_params, self) => {
		const presetsTable = self.table(CustomPresetsTable);
		const policiesTable = self.table(SessionPoliciesTable);
		const customPresets = self.writable<readonly GuardrailPreset[]>([]);

		const mergedPresets = self.derive([customPresets], ([custom]): GuardrailPreset[] => [
			...BUILTIN_PRESETS,
			...custom,
		]);

		const reloadPresets = async (ctx: Context): Promise<GuardrailPreset[]> => {
			const page = await self.tx((tx) => tx.page(presetsTable, query(CustomPresetsTable), 200), ctx);
			const next: GuardrailPreset[] = page.items.map((r) => ({
				id: r.id,
				name: r.name,
				description: r.description,
				builtin: false,
				rules: [...r.rules],
			}));
			customPresets.set(next);
			return [...BUILTIN_PRESETS, ...next];
		};

		self.open(
			async (ctx) => {
				await reloadPresets(ctx);
			},
			() => {},
		);

		return {
			presets: mergedPresets,
			savePreset: async ({ id, name, description, rules }, ctx) => {
				const cleanId = id
					.trim()
					.toLowerCase()
					.replace(/[^a-z0-9_-]+/g, "-");
				if (!cleanId) throw invalid("args", "guardrails: preset id is required");
				if (BUILTIN_IDS.has(cleanId)) {
					throw invalid("args", `guardrails: cannot overwrite built-in preset "${cleanId}"`);
				}
				await self.tx(
					(tx) => tx.put(presetsTable, { id: cleanId, name: name.trim(), description: description.trim(), rules }),
					ctx,
				);
				return await reloadPresets(ctx);
			},
			deletePreset: async ({ id }, ctx) => {
				if (BUILTIN_IDS.has(id)) throw invalid("args", "guardrails: cannot delete a built-in preset");
				await self.tx((tx) => tx.delete(presetsTable, { id }), ctx);
				return await reloadPresets(ctx);
			},
			getPolicy: async ({ session }, ctx) => {
				const row = await self.tx((tx) => tx.get(policiesTable, { session }), ctx);
				if (!row) return DEFAULT_SESSION_POLICY;
				return {
					enabled: row.enabled,
					presetId: row.presetId,
					customRules: [...row.customRules],
					locked: row.locked,
					setBy: row.setBy,
				};
			},
			savePolicy: async ({ session, policy }, ctx) => {
				await self.tx((tx) => tx.put(policiesTable, { session, ...policy }), ctx);
				const board = await ctx.get(SessionPolicyBoard, { session });
				try {
					await board.put(policy, ctx);
				} finally {
					board.release();
				}
				return policy;
			},
			verifyExclusiveOwner: async ({ session }, ctx) => {
				await requireExclusiveOwnerAgent(session, ctx);
				return true;
			},
		};
	});

	host.serve(SessionPolicyBoard, ({ session }, self) => {
		const store = self.get(GuardrailsStore, {});
		const policy = self.writable<SessionGuardrailPolicy>(DEFAULT_SESSION_POLICY);

		self.open(
			async (ctx) => {
				const loaded = await store.getPolicy({ session }, ctx);
				policy.set(loaded);
			},
			() => {},
		);

		return {
			policy: self.derive([policy], ([now]) => now),
			put: async (next) => {
				policy.set(next);
				return next;
			},
		};
	});

	host.serve(
		GuardrailsHub,
		(_params, _principal, admitted, self) => {
			const store = self.get(GuardrailsStore, {});

			const ensureOwner = () => {
				if (!admitted.isOwner) throw forbidden("guardrails: only the Pi owner may manage presets");
			};

			return {
				presets: store.presets,
				canConfigure: constant(admitted.isOwner),
				savePreset: (args, ctx) => {
					ensureOwner();
					return store.savePreset(args, ctx);
				},
				deletePreset: (args, ctx) => {
					ensureOwner();
					return store.deletePreset(args, ctx);
				},
				getPolicy: async ({ session }, ctx) => {
					if (!admitted.isOwner) {
						if (!admitted.isWorker || !admitted.session) {
							throw forbidden("guardrails: unauthorized policy read");
						}
						await store.verifyExclusiveOwner({ session: admitted.session }, ctx);
					}
					return await store.getPolicy({ session }, ctx);
				},
				setPolicy: async ({ session, enabled, presetId, customRules, locked }, ctx) => {
					let setBy = "owner";
					let nextLocked = locked ?? false;

					if (!admitted.isOwner) {
						if (!admitted.isWorker || !admitted.session) {
							throw forbidden("guardrails: only the owner or an exclusive owner agent may set policies");
						}
						await store.verifyExclusiveOwner({ session: admitted.session }, ctx);
						const existing = await store.getPolicy({ session }, ctx);
						// A locked policy can only be modified by the human owner or the exact parent session that locked it.
						if (existing.locked && existing.setBy !== `parent:${admitted.session}`) {
							throw forbidden("guardrails: this session's guardrail policy is locked by a parent or owner");
						}
						setBy = `parent:${admitted.session}`;
						// Parent enforcing policy on another session defaults to `locked: true` unless explicitly false.
						nextLocked = locked ?? admitted.session !== session;
					}

					const cur = await store.getPolicy({ session }, ctx);
					const next: SessionGuardrailPolicy = {
						enabled,
						presetId: presetId !== undefined ? presetId.trim() : cur.presetId,
						customRules: customRules !== undefined ? customRules : cur.customRules,
						locked: nextLocked,
						setBy,
					};
					return await store.savePolicy({ session, policy: next }, ctx);
				},
			};
		},
		{ admit: hubAccess },
	);

	host.serve(
		SessionGuardrails,
		({ session }, _principal, admitted, self) => {
			const store = self.get(GuardrailsStore, {});
			const board = self.get(SessionPolicyBoard, { session });

			const effectiveRules = self.derive([board.policy, store.presets], ([policy, presets]): GuardrailRule[] => {
				if (!policy.enabled) return [];
				const preset = policy.presetId ? presets.find((p) => p.id === policy.presetId) : undefined;
				return [...(preset?.rules ?? []), ...policy.customRules];
			});

			return {
				policy: board.policy,
				effectiveRules,
				canEdit: constant(admitted.canEdit),
				setPolicy: async ({ enabled, presetId, customRules, locked }, ctx) => {
					if (!admitted.canEdit) throw forbidden("guardrails: read-only session policy");
					const cur = board.policy.value;
					const next: SessionGuardrailPolicy = {
						enabled,
						presetId: presetId !== undefined ? presetId.trim() : cur.presetId,
						customRules: customRules !== undefined ? customRules : cur.customRules,
						locked: locked !== undefined ? locked : cur.locked,
						setBy: "owner",
					};
					return await store.savePolicy({ session, policy: next }, ctx);
				},
			};
		},
		{ admit: sessionAccess },
	);
});
