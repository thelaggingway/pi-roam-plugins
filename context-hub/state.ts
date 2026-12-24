import { arr, obj, str } from "@earendil-works/pi-roam/v1";
import { contextHub } from "./plugin.ts";
export const Library = contextHub.preference<{ pins: string[]; recent: string[] }>("library", {
	version: 1,
	schema: obj({ pins: arr(str({ max: 512 }), { max: 40 }), recent: arr(str({ max: 512 }), { max: 15 }) }),
	default: { pins: [], recent: [] },
});
