import { ControlPlugins } from "@earendil-works/pi-roam/v1/control";
import { useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import type { SourceProps } from "./contract.web.ts";

const READ = ["plugins"] as const;
export function PluginSource({ report }: SourceProps) {
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	useEffect(() => {
		if (!owner) report({ items: [], notice: "Plugin inventory requires owner access." });
	}, [owner, report]);
	return owner ? <Loaded report={report} /> : null;
}
function Loaded({ report }: Pick<SourceProps, "report">) {
	const plugins = useHeld(ControlPlugins, {}, READ);
	const rows = plugins.kind === "ready" ? plugins.held.data.plugins.rows : undefined;
	useEffect(() => {
		report({
			loading: plugins.kind === "loading",
			items: (rows ?? [])
				.filter((p) => p.state.kind === "loaded")
				.map(({ plugin, manifest }) => ({
					id: plugin,
					label: manifest?.title || plugin,
					hint: plugin,
					text: `Pi Roam plugin: ${plugin}`,
				})),
		});
	}, [rows, plugins.kind, report]);
	return null;
}
