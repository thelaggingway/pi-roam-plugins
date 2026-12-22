// What a service's plugin says of its service: where it is, and the paths Pi's server sends for the page. A path is its
// segments; `*` stands for one id. Anything else is refused, so the app is no open proxy.

type Path = readonly string[];
export type ServicePaths = {
	readonly title: string;
	/** Its API's address. */
	readonly base: string;
	readonly reads: readonly Path[];
	readonly writes: readonly Path[];
	/** Event streams relayed as they come. */
	readonly streams: readonly Path[];
	/** Reads the server repeats and streams the changes of, for an API without a stream of its own. */
	readonly follows: readonly Path[];
};

/** Whether `path` is one of `allowed`. */
export function allows(allowed: readonly Path[], path: Path): boolean {
	return allowed.some(
		(one) =>
			one.length === path.length &&
			one.every((part, at) => (part === "*" ? /^[\w.:-]{1,200}$/.test(path[at] ?? "") : part === path[at])),
	);
}
