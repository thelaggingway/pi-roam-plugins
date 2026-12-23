// Server facet for `vision`: stores global preferred vision fallback model and max image size.

import {
	type Admission,
	type Admit,
	allow,
	constant,
	defineFacet,
	deny,
	forbidden,
	int,
	method,
	type PiRoamPrincipal,
	str,
} from "@earendil-works/pi-roam/v1";
import { callerKey, OwnerAccess } from "@earendil-works/pi-roam/v1/server";
import { DEFAULT_VISION_MAX_BYTES, VisionConfig, VisionSettings } from "./contract.ts";
import { visionPlugin } from "./plugin.ts";

const ROW_ID = "default";
const DEFAULT_CONFIG: VisionConfig = {
	preferredModel: "",
	maxBytes: DEFAULT_VISION_MAX_BYTES,
};

const VisionConfigTable = visionPlugin.table("config", {
	version: 1,
	columns: {
		id: str(),
		preferredModel: str(),
		maxBytes: int(),
	},
	key: ["id"],
});

const VisionStore = visionPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		config: VisionConfig,
		save: method(VisionConfig, VisionConfig),
	},
});

const settingsAccess: Admit<typeof VisionSettings, PiRoamPrincipal> = (_params, principal, self) => {
	if (principal.kind === "server") return constant(allow({ owner: true }));
	if (principal.kind === "worker") return constant(allow({ owner: false }));
	if (principal.kind === "person") {
		const access = self.get(OwnerAccess, { callerKey: callerKey(principal) });
		return self.derive(
			[access.owner],
			([isOwner]): Admission<{ owner: boolean }> => allow({ owner: isOwner === true }),
		);
	}
	return constant(deny("vision: unauthorized"));
};

export default defineFacet((host) => {
	host.serve(VisionStore, (_params, self) => {
		const table = self.table(VisionConfigTable);
		const config = self.writable<VisionConfig>(DEFAULT_CONFIG);

		self.open(
			async (ctx) => {
				const row = await self.tx((tx) => tx.get(table, { id: ROW_ID }), ctx);
				if (row !== undefined) {
					config.set({ preferredModel: row.preferredModel, maxBytes: row.maxBytes });
				}
			},
			() => {},
		);

		return {
			config: self.derive([config], ([now]) => now),
			save: async (next, ctx) => {
				await self.tx((tx) => tx.put(table, { id: ROW_ID, ...next }), ctx);
				config.set(next);
				return next;
			},
		};
	});

	host.serve(
		VisionSettings,
		(_params, _principal, admitted, self) => {
			const store = self.get(VisionStore, {});
			return {
				config: store.config,
				canConfigure: constant(admitted.owner),
				setConfig: async (patch, ctx) => {
					if (!admitted.owner) throw forbidden("vision: only the Pi owner may change vision settings");
					const cur = store.config.value;
					const next: VisionConfig = {
						preferredModel: patch.preferredModel !== undefined ? patch.preferredModel.trim() : cur.preferredModel,
						maxBytes: patch.maxBytes !== undefined ? patch.maxBytes : cur.maxBytes,
					};
					return await store.save(next, ctx);
				},
			};
		},
		{ admit: settingsAccess },
	);
});
