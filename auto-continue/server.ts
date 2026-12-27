// Server facet for `auto-continue`: persists per-session opt-in auto-continue policies (default OFF).

import {
	type Admission,
	type Admit,
	allow,
	bool,
	constant,
	defineFacet,
	deny,
	forbidden,
	int,
	method,
	obj,
	type PiRoamPrincipal,
	SessionId,
} from "@earendil-works/pi-roam/v1";
import { callerKey, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { AutoContinuePolicy, DEFAULT_AUTO_CONTINUE_POLICY, SessionAutoContinue } from "./contract.ts";
import { autoContinuePlugin } from "./plugin.ts";

const PolicyTable = autoContinuePlugin.table("policies", {
	version: 1,
	columns: {
		session: SessionId,
		enabled: bool(),
		maxRetries: int(),
		continueOnLength: bool(),
		baseDelaySeconds: int(),
	},
	key: ["session"],
});

const PolicyStore = autoContinuePlugin.local("store", {
	version: 1,
	params: {},
	members: {
		get: method(obj({ session: SessionId }), AutoContinuePolicy),
		save: method(obj({ session: SessionId, policy: AutoContinuePolicy }), AutoContinuePolicy),
	},
});

const PolicyBoard = autoContinuePlugin.local("board", {
	version: 1,
	params: { session: SessionId },
	members: {
		policy: AutoContinuePolicy,
		put: method(AutoContinuePolicy, AutoContinuePolicy),
	},
});

const policyAccess: Admit<typeof SessionAutoContinue, PiRoamPrincipal> = ({ session }, principal, self) => {
	if (principal.kind === "server") return constant(allow({ canConfigure: true }));
	if (principal.kind === "worker") {
		return constant(
			principal.session === session
				? allow({ canConfigure: false })
				: deny("auto-continue: worker may only read its own session policy"),
		);
	}
	if (principal.kind === "person") {
		const { answer } = self.get(SessionAccess, { session, callerKey: callerKey(principal) });
		return self.derive(
			[answer],
			([given]): Admission<{ canConfigure: boolean }> =>
				given === null
					? deny("auto-continue: no access to this session")
					: allow({ canConfigure: given.ticks.includes("configure") }),
		);
	}
	return constant(deny("auto-continue: unauthorized"));
};

export default defineFacet((host) => {
	host.serve(PolicyStore, (_params, self) => {
		const table = self.table(PolicyTable);
		return {
			get: async ({ session }, ctx) => {
				const row = await self.tx((tx) => tx.get(table, { session }), ctx);
				if (!row) return DEFAULT_AUTO_CONTINUE_POLICY;
				return {
					enabled: row.enabled,
					maxRetries: row.maxRetries,
					continueOnLength: row.continueOnLength,
					baseDelaySeconds: row.baseDelaySeconds,
				};
			},
			save: async ({ session, policy }, ctx) => {
				await self.tx((tx) => tx.put(table, { session, ...policy }), ctx);
				const board = await ctx.get(PolicyBoard, { session });
				try {
					await board.put(policy, ctx);
				} finally {
					board.release();
				}
				return policy;
			},
		};
	});

	host.serve(PolicyBoard, ({ session }, self) => {
		const store = self.get(PolicyStore, {});
		const policy = self.writable<AutoContinuePolicy>(DEFAULT_AUTO_CONTINUE_POLICY);

		self.open(
			async (ctx) => {
				const loaded = await store.get({ session }, ctx);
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
		SessionAutoContinue,
		({ session }, _principal, admitted, self) => {
			const store = self.get(PolicyStore, {});
			const board = self.get(PolicyBoard, { session });
			return {
				policy: board.policy,
				canConfigure: constant(admitted.canConfigure),
				setPolicy: async (patch, ctx) => {
					if (!admitted.canConfigure) throw forbidden("auto-continue: cannot modify policy");
					const cur = board.policy.value;
					const next: AutoContinuePolicy = {
						enabled: patch.enabled ?? cur.enabled,
						maxRetries: patch.maxRetries ?? cur.maxRetries,
						continueOnLength: patch.continueOnLength ?? cur.continueOnLength,
						baseDelaySeconds: patch.baseDelaySeconds ?? cur.baseDelaySeconds,
					};
					return await store.save({ session, policy: next }, ctx);
				},
			};
		},
		{ admit: policyAccess },
	);
});
