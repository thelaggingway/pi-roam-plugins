// How a person set their canvas, on every device.

import { arr, num, obj, oneOf, type Static, str } from "@earendil-works/pi-roam/v1";
import { canvasPlugin } from "./plugin.ts";

/** How far a person moved an island of the canvas from where it stands by itself. */
const Moved = obj({ island: str({ max: 200 }), x: num(), y: num() });
type Moved = Static<typeof Moved>;

export const BoardPreference = canvasPlugin.preference<{ by: "project" | "state"; moved: Moved[] }>("board", {
	version: 1,
	schema: obj({ by: oneOf("project", "state"), moved: arr(Moved, { max: 200 }) }),
	default: { by: "state", moved: [] },
});
