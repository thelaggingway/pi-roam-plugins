// A service app's piece of the address: one of its views.

import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

export type Views = readonly (readonly [key: string, label: string])[];
export type Spot = { readonly view: string };

/** The key and address of the service, the last view of each. */
export const CONNECTION = ["connection", "Connection"] as const;

export function serviceRoute(views: Views): RouteShape<Spot> {
	return {
		parse: ([view = views[0]![0], ...rest]) =>
			rest.length === 0 && views.some(([key]) => key === view) ? { value: { view }, inner: [] } : undefined,
		format: ({ view }) => [view],
	};
}
