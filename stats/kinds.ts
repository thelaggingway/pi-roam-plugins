// The four kinds a request's tokens are of, in their one order everywhere (their colours follow it).

export const KINDS = [
	{ key: "input", label: "Input" },
	{ key: "output", label: "Output" },
	{ key: "cacheRead", label: "Cache read" },
	{ key: "cacheWrite", label: "Cache write" },
] as const;
