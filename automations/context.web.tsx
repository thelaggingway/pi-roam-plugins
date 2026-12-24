import { homePath, navigate, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import type { SourceProps } from "../context-hub/contract.web.ts";
import { AutomationsApp, AutomationsHub } from "./contract.ts";

const READ = ["tasks", "canManage"] as const;
const PARAMS = {} as const;
function open() {
	navigate(homePath([], AutomationsApp));
}

// The tasks watch contains full records. Never subscribe on a non-owner's behalf.
export function AutomationReferences({ report }: SourceProps) {
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	useEffect(() => {
		if (!owner) report({ items: [], notice: "Automation references require owner access." });
	}, [owner, report]);
	return owner ? <Tasks report={report} /> : null;
}
function Tasks({ report }: Pick<SourceProps, "report">) {
	const hub = useHeld(AutomationsHub, PARAMS, READ);
	const kind = hub.kind;
	const tasks = hub.kind === "ready" && hub.held.data.canManage ? hub.held.data.tasks : undefined;
	const last = useRef("");
	useEffect(() => {
		if (!tasks) {
			last.current = "";
			report(kind === "loading" ? { items: [], loading: true } : { items: [], notice: "Automations unavailable." });
			return;
		}
		const result = {
			items: tasks.slice(0, 80).map(({ id, name, enabled, schedule }) => ({
				id,
				label: name,
				hint: `${enabled ? "Enabled" : "Paused"} · ${schedule.type}`,
				text: `Automation ${JSON.stringify(name)} (ID: ${id})`,
				open,
				openLabel: "Open Automations",
			})),
			notice: tasks.length === 0 ? "No automations found." : undefined,
		};
		const key = JSON.stringify(result);
		if (key === last.current) return;
		last.current = key;
		report(result);
	}, [kind, tasks, report]);
	return null;
}
