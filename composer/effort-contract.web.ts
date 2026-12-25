import { plugin } from "@earendil-works/pi-roam/v1/web";
import type { ComponentType } from "react";

export type EffortRows = readonly { providerName: string; model: string; levels: readonly string[] }[];
export type EffortSource = { id: string; component: ComponentType<{ report: (rows: EffortRows) => void }> };
export const EffortSources = plugin("composer").registry<readonly EffortSource[], readonly EffortSource[]>(
	"effort-sources",
	{ version: 1 },
);
