import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { homePath, navigate, useMe, useThings } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import { AscendApp } from "../ascend/contract.ts";
import type { SourceProps } from "../context-hub/contract.web.ts";
import { usePi } from "../shared/sessions/sessions.ts";
import { InstaboxMachineKind } from "./contract.ts";

function open() {
	navigate(homePath(["fleet"], AscendApp));
}
export function FleetReferences({ report }: SourceProps) {
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	const pi = usePi();
	useEffect(() => {
		if (!owner || pi === PI_WORKSPACE)
			report({
				items: [],
				notice: owner ? "Fleet workspace unavailable." : "Fleet references require owner access.",
			});
	}, [owner, pi, report]);
	return owner && pi !== PI_WORKSPACE ? <Devices workspace={pi} report={report} /> : null;
}
// Only directory metadata: no machine status, controller settings or connection probes.
function Devices({ workspace, report }: Pick<SourceProps, "workspace" | "report">) {
	const machines = useThings(workspace, { kind: InstaboxMachineKind });
	const kind = machines.kind;
	const rows = machines.kind === "ready" ? machines.rows : undefined;
	const last = useRef("");
	useEffect(() => {
		if (!rows) {
			last.current = "";
			report(
				kind === "loading" ? { items: [], loading: true } : { items: [], notice: "Fleet directory unavailable." },
			);
			return;
		}
		const result = {
			items: rows.slice(0, 80).map(({ thing, name }) => ({
				id: thing,
				label: name,
				hint: "InstaBox VM",
				text: `InstaBox machine ${JSON.stringify(name)} (Pi Roam thing: ${thing})`,
				open,
				openLabel: "Review Fleet",
			})),
			notice: rows.length === 0 ? "No registered machines." : undefined,
		};
		const key = JSON.stringify(result);
		if (key === last.current) return;
		last.current = key;
		report(result);
	}, [kind, rows, report]);
	return null;
}
