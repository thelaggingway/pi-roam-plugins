// One scheduler per report range. A revision arriving during a request cannot invalidate that request
// forever. Let it publish, then fetch the newest figures once the burst settles or reaches its limit.
export function historyRefresh<T>(load: () => Promise<T | undefined>, publish: (report: T) => void) {
	let seen: number | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let first: number | undefined;
	let running = false;
	let due = false;
	let generation = 0;
	const run = async () => {
		first = undefined;
		timer = undefined;
		if (running) {
			due = true;
			return;
		}
		running = true;
		const request = generation;
		const report = await load();
		if (request !== generation) return;
		running = false;
		if (report !== undefined) publish(report);
		if (due) {
			due = false;
			void run();
		}
	};
	return {
		changed(revision: number) {
			if (revision === seen) return;
			const initial = seen === undefined;
			seen = revision;
			if (initial) {
				void run();
				return;
			}
			if (due) return;
			const now = Date.now();
			first ??= now;
			clearTimeout(timer);
			timer = setTimeout(run, Math.max(0, Math.min(150, first + 1000 - now)));
		},
		stop() {
			generation++;
			seen = undefined;
			first = undefined;
			clearTimeout(timer);
			running = false;
			due = false;
		},
	};
}
