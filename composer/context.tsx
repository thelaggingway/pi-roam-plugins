import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect } from "react";
import type { SourceProps } from "../context-hub/contract.web.ts";
import { isAcp, Presets } from "./presets.ts";
export function PresetReferences({ report }: SourceProps) {
	const [presets] = usePreference(Presets);
	useEffect(() => {
		report({
			items: presets.map((p) => ({
				id: p.alias,
				label: `@${p.alias}`,
				hint: `${p.model} · ${isAcp(p) ? `ACP · ${p.acpLevel || "default"}` : p.thinking}`,
				text: `@${p.alias}`,
			})),
		});
	}, [presets, report]);
	return null;
}
