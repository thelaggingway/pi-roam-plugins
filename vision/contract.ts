// Shared contract for `vision`: owner-configurable vision fallback model for `vision__inspect_image`.

import { bool, int, method, obj, opt, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { visionPlugin } from "./plugin.ts";

export const DEFAULT_VISION_MAX_BYTES = 10 * 1024 * 1024;

export const VisionConfig = obj({
	/** Optional `provider/modelId` or `modelId` override; empty string auto-selects the first vision-capable model. */
	preferredModel: str({ max: 200 }),
	/** Maximum image file size in bytes (default 10 MiB). */
	maxBytes: int({ min: 65_536, max: 25_000_000 }),
});
export type VisionConfig = Static<typeof VisionConfig>;

export const VisionSettings = visionPlugin.remote("settings", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ owner: bool() }),
	state: {
		config: VisionConfig,
		canConfigure: bool(),
	},
	methods: {
		setConfig: method(
			obj({
				preferredModel: opt(str({ max: 200 })),
				maxBytes: opt(int({ min: 65_536, max: 25_000_000 })),
			}),
			VisionConfig,
		),
	},
});
