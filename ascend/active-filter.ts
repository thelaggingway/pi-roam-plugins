import { checkValue } from "@earendil-works/pi-roam/v1";
import { useMe } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useState } from "react";
import { SavedLensFilter } from "./lenses.ts";
import { type Filter, NO_FILTER } from "./tree.ts";

function restore(key: string): Filter {
	try {
		const raw = key && localStorage.getItem(key);
		if (raw) {
			const value = JSON.parse(raw);
			if (!checkValue(SavedLensFilter, value) && value.statuses) return value;
		}
	} catch {
		/* Corrupt storage or browser privacy settings. */
	}
	return NO_FILTER;
}

// Save on explicit changes only. Mounting another tab must never wipe an existing filter.
export function useActiveFilter() {
	const me = useMe();
	const key = me?.kind === "person" ? `ascend.active-filter.v1:${me.person}` : "";
	const [state, set] = useState(() => ({ key, filter: restore(key) }));
	const update = useCallback(
		(filter: Filter) => {
			set({ key, filter });
			if (!key) return;
			try {
				if (filter === NO_FILTER) localStorage.removeItem(key);
				else localStorage.setItem(key, JSON.stringify(filter));
			} catch {
				/* Filtering still works in memory when storage is unavailable. */
			}
		},
		[key],
	);
	if (state.key !== key) set({ key, filter: restore(key) });
	return [state.key === key ? state.filter : NO_FILTER, update] as const;
}
