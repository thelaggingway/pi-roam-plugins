import { LIMIT, type Repository, type Snapshot } from "./contract.ts";
export const TTL = 10 * 60_000;
const empty = (notice = "", blocked = false): Snapshot => ({ repos: [], expires: 0, notice, blocked });
/** gh --jq projects each page before it leaves the process. Validate again before publishing. */
export async function discover(read: (page: number) => Promise<string>) {
	const rows = new Map<string, Repository>();
	let capped = false;
	for (let page = 1; page <= LIMIT / 100; page++) {
		const data: unknown = JSON.parse(await read(page));
		if (!Array.isArray(data) || data.length > 100) throw Error("Invalid GitHub response");
		for (const r of data) {
			if (
				!Number.isSafeInteger(r?.id) ||
				r.id < 1 ||
				typeof r.full_name !== "string" ||
				!/^[-a-z0-9]{1,39}\/[a-z0-9._-]{1,100}$/i.test(r.full_name) ||
				!["private", "public", "internal"].includes(r.visibility)
			)
				continue;
			const description =
				typeof r.description === "string"
					? r.description
							.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
							.trim()
							.slice(0, 200)
					: "";
			rows.set(r.full_name.toLowerCase(), {
				id: String(r.id),
				name: r.full_name,
				visibility: r.visibility,
				description,
			});
		}
		if (data.length < 100) break;
		capped = page === LIMIT / 100;
	}
	return { repos: [...rows.values()], capped };
}
/** A single owner directory survives closing a picker; clear invalidates pending work. */
export class Directory {
	private current = empty();
	private epoch = 0;
	private flight?: Promise<boolean> | undefined;
	private timer?: ReturnType<typeof setTimeout> | undefined;
	private listeners = new Set<(snapshot: Snapshot) => void>();
	private readonly read: (page: number) => Promise<string>;
	constructor(read: (page: number) => Promise<string>) {
		this.read = read;
	}
	snapshot() {
		if (this.current.expires && this.current.expires <= Date.now()) this.publish(empty());
		return this.current;
	}
	watch(fn: (s: Snapshot) => void) {
		this.listeners.add(fn);
		fn(this.snapshot());
		return () => {
			this.listeners.delete(fn);
		};
	}
	private publish(next: Snapshot) {
		clearTimeout(this.timer);
		this.current = next;
		if (next.expires) this.timer = setTimeout(() => this.publish(empty()), TTL).unref();
		for (const fn of this.listeners) fn(next);
	}
	clear() {
		this.epoch++;
		this.flight = undefined;
		this.publish(empty("Cleared. Load manually to resume automatic refresh.", true));
	}
	async refresh(lazy: boolean) {
		const prior = this.snapshot();
		if (lazy && (prior.expires || prior.blocked)) return !!prior.expires;
		if (this.flight) return this.flight;
		const epoch = this.epoch;
		this.flight = discover(async (page) => {
			if (epoch !== this.epoch) throw Error("Cleared");
			return this.read(page);
		})
			.then(({ repos, capped }) => {
				if (epoch !== this.epoch) return false;
				this.publish({
					repos,
					expires: Date.now() + TTL,
					blocked: false,
					notice: capped ? `Limited to the ${LIMIT} most recently updated repositories.` : "",
				});
				return true;
			})
			.catch(() => {
				if (epoch === this.epoch)
					this.publish(
						empty("GitHub unavailable. Check gh auth status on the host, then refresh manually.", true),
					);
				return false;
			})
			.finally(() => {
				if (epoch === this.epoch) this.flight = undefined;
			});
		return this.flight;
	}
}
