import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useEffect } from "react";
import type { SourceProps } from "../context-hub/contract.web.ts";
import { presetReference } from "./preset-labels.ts";
import { Presets } from "./presets.ts";
export function PresetReferences({ report, session, workspace }: SourceProps) {
	const [presets] = usePreference(Presets);
	const models = useSessionModels(session ?? workspace, session ? "own" : "new");
	const rows = models.kind === "ready" ? models.rows : undefined;
	useEffect(() => {
		report({ loading: models.kind === "loading", items: presets.map((p) => presetReference(p, rows ?? [])) });
	}, [presets, report, rows, models.kind]);
	return null;
}
