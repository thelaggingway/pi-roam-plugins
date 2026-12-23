// The stats on the server: the store, and the three objects over it. Admission is the only access check: a worker
// records for its own session, a session's readers see its figures, the owner sees the report across sessions.

import {
	type Admission,
	type Admit,
	allow,
	constant,
	defineFacet,
	deny,
	forbidden,
	invalid,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, callerKey, OwnerAccess, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { CompactionDefaults, HostResources, SessionStats, StatsHistory, StatsRecorder } from "./contract.ts";
import { createHostSampler } from "./host.server.ts";
import { LiveBoard, StatsStore, serveStore } from "./store.ts";

const ADMITTED: Admission<Record<string, never>> = allow({});
const NO_ACCESS: Admission<never> = deny("stats: no access to this session's figures");

const compactionAccess: Admit<typeof CompactionDefaults, PiRoamPrincipal> = (_params, principal, self) => {
	if (principal.kind === "server") return constant(allow({ owner: true }));
	if (principal.kind === "worker") return constant(allow({ owner: false }));
	if (principal.kind === "person") {
		const access = self.get(OwnerAccess, { callerKey: callerKey(principal) });
		return self.derive([access.owner], ([isOwner]) => allow({ owner: isOwner === true }));
	}
	return constant(NO_ACCESS);
};

const ownWorker: Admit<typeof StatsRecorder, PiRoamPrincipal> = ({ session }, principal) =>
	constant(
		principal.kind === "server" || (principal.kind === "worker" && principal.session === session)
			? ADMITTED
			: NO_ACCESS,
	);

const reader: Admit<typeof SessionStats, PiRoamPrincipal> = ({ session }, principal, self) => {
	if (principal.kind === "server") return constant(ADMITTED);
	if (principal.kind === "worker") return constant(NO_ACCESS);
	const { answer } = self.get(SessionAccess, { session, callerKey: callerKey(principal) });
	return self.derive([answer], ([given]) => (given === null ? NO_ACCESS : ADMITTED));
};

export default defineFacet((host) => {
	serveStore(host);
	host.serve(
		StatsRecorder,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(StatsStore, {});
			const board = self.get(LiveBoard, { session });
			return {
				record: (row, ctx) => {
					if (row.session !== session) throw invalid("args", "stats: a worker records its own session only");
					return store.record(row, ctx);
				},
				tools: (round, ctx) => store.tools({ session, round }, ctx),
				live: (next, ctx) => board.put(next, ctx),
			};
		},
		{ admit: ownWorker },
	);
	host.serve(
		SessionStats,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(StatsStore, {});
			return {
				responses: self.list("responses", [[store.responses.ofSession, { session }]]).value,
				toolSpans: self.list("toolSpans", [[store.toolSpans.ofSession, { session }]]).value,
				live: self.get(LiveBoard, { session }).live,
			};
		},
		{ admit: reader },
	);
	host.serve(
		StatsHistory,
		(_params, _principal, _admitted, self) => {
			const store = self.get(StatsStore, {});
			return { revision: store.revision, report: (request, ctx) => store.report(request, ctx) };
		},
		{ admit: admitOwner },
	);
	const sampleHost = createHostSampler();
	host.serve(
		HostResources,
		() => ({
			sample: async () => sampleHost(),
		}),
		{ admit: admitOwner },
	);
	host.serve(
		CompactionDefaults,
		(_params, _principal, admitted, self) => {
			const store = self.get(StatsStore, {});
			return {
				value: store.compactionDefault,
				canConfigure: constant(admitted.owner),
				set: (args, ctx) => {
					if (!admitted.owner) throw forbidden("stats: only the Pi owner may change global default compaction");
					return store.setCompactionDefault(args, ctx);
				},
			};
		},
		{ admit: compactionAccess },
	);
});
