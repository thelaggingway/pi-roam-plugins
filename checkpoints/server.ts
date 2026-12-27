// Server facet for `checkpoints`: persists per-turn git-object snapshot records per session.

import {
	type Admission,
	type Admit,
	allow,
	arr,
	bool,
	constant,
	defineFacet,
	deny,
	EpochMs,
	eq,
	forbidden,
	int,
	invalid,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	query,
	SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import { callerKey, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { CheckpointEntry, SessionCheckpoints } from "./contract.ts";
import { checkpointsPlugin } from "./plugin.ts";

const CheckpointsTable = checkpointsPlugin.table("entries", {
	version: 1,
	columns: {
		id: str(),
		session: SessionId,
		conversation: str(),
		at: EpochMs,
		folder: str(),
		treeHash: str(),
		headRef: str(),
		triggerTool: str(),
		label: str(),
	},
	key: ["id"],
	indexes: { by_session: ["session", "at"] },
});

const CheckpointsStore = checkpointsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		revision: int(),
		record: method(CheckpointEntry, CheckpointEntry),
		list: method(obj({ session: SessionId, limit: opt(int()) }), arr(CheckpointEntry)),
		clear: method(obj({ session: SessionId }), bool()),
	},
});

const checkpointAccess: Admit<typeof SessionCheckpoints, PiRoamPrincipal> = ({ session }, principal, self) => {
	if (principal.kind === "server") return constant(allow({ isWorker: true, canManage: true }));
	if (principal.kind === "worker") {
		return constant(
			principal.session === session
				? allow({ isWorker: true, canManage: true })
				: deny("checkpoints: worker may only access its own session"),
		);
	}
	if (principal.kind === "person") {
		const { answer } = self.get(SessionAccess, { session, callerKey: callerKey(principal) });
		return self.derive(
			[answer],
			([given]): Admission<{ isWorker: boolean; canManage: boolean }> =>
				given === null
					? deny("checkpoints: no access to this session")
					: allow({ isWorker: false, canManage: given.ticks.includes("configure") }),
		);
	}
	return constant(deny("checkpoints: unauthorized"));
};

export default defineFacet((host) => {
	host.serve(CheckpointsStore, (_params, self) => {
		const table = self.table(CheckpointsTable);
		const revision = self.writable(0);
		const bump = () => revision.set(revision.value + 1);

		return {
			revision: self.derive([revision], ([now]) => now),
			record: async (entry, ctx) => {
				await self.tx((tx) => tx.put(table, entry), ctx);
				bump();
				return entry;
			},
			list: async ({ session, limit }, ctx) => {
				const max = Math.min(200, Math.max(1, limit ?? 50));
				const page = await self.tx(async (tx) => {
					const q = query(CheckpointsTable)
						.where((row) => eq(row.session, session))
						.orderBy((row) => row.at, "desc");
					return await tx.page(table, q, max);
				}, ctx);
				return page.items;
			},
			clear: async ({ session }, ctx) => {
				const page = await self.tx(async (tx) => {
					const q = query(CheckpointsTable).where((row) => eq(row.session, session));
					return await tx.page(table, q, 500);
				}, ctx);
				if (page.items.length > 0) {
					await self.tx(async (tx) => {
						for (const r of page.items) tx.delete(table, { id: r.id });
					}, ctx);
					bump();
				}
				return true;
			},
		};
	});

	host.serve(
		SessionCheckpoints,
		({ session }, _principal, admitted, self) => {
			const store = self.get(CheckpointsStore, {});
			return {
				revision: store.revision,
				list: ({ limit }, ctx) => store.list({ session, ...(limit !== undefined ? { limit } : {}) }, ctx),
				record: (entry, ctx) => {
					if (!admitted.isWorker) throw forbidden("checkpoints: only the session worker may record checkpoints");
					if (entry.session !== session) throw invalid("args", "checkpoints: session mismatch");
					return store.record(entry, ctx);
				},
				clear: (_args, ctx) => {
					if (!admitted.canManage) throw forbidden("checkpoints: cannot clear");
					return store.clear({ session }, ctx);
				},
			};
		},
		{ admit: checkpointAccess },
	);
});
