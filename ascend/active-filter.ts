import { checkValue } from "@earendil-works/pi-roam/v1";
import { useMe } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import { SavedLensFilter } from "./lenses.ts";
import { type Filter, filtersOn, NO_FILTER } from "./tree.ts";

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

function persist(key: string, filter: Filter): void {
	if (!key) return;
	try {
		if (filtersOn(filter) === 0 && !filter.query.trim()) localStorage.removeItem(key);
		else localStorage.setItem(key, JSON.stringify(filter));
	} catch {
		/* Filtering still works in memory when storage is unavailable. */
	}
}

// Save on explicit changes only. Mounting another tab must never wipe an existing filter.
export function useActiveFilter() {
	const me = useMe();
	const key = me?.kind === "person" ? `ascend.active-filter.v1:${me.person}` : "";
	const [state, set] = useState(() => ({ key, filter: restore(key) }));
	const dirtyBeforeKey = useRef(false);

	const update = useCallback(
		(filter: Filter) => {
			if (!key) dirtyBeforeKey.current = true;
			else dirtyBeforeKey.current = false;
			set({ key, filter });
			persist(key, filter);
		},
		[key],
	);

	useEffect(() => {
		if (state.key === key) return;
		if (key && dirtyBeforeKey.current) {
			dirtyBeforeKey.current = false;
			persist(key, state.filter);
			set({ key, filter: state.filter });
			return;
		}
		set({ key, filter: restore(key) });
	}, [key, state.filter, state.key]);

	return [state.filter, update] as const;
}
