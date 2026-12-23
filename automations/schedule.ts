// Pure DST-aware IANA timezone schedule math and dual-timezone formatting (default: Australia/Sydney + Asia/Kolkata).

export const DEFAULT_PRIMARY_TZ = "Australia/Sydney";
export const DEFAULT_SECONDARY_TZ = "Asia/Kolkata";

export type FixedTimeSchedule = {
	readonly type: "fixed_time";
	/** HH:MM in 24h format, e.g. "09:00". */
	readonly timeOfDay: string;
	/** 0 = Sun, 1 = Mon, ..., 6 = Sat. Empty array means every day. */
	readonly weekdays: readonly number[];
};

export type IntervalSchedule = {
	readonly type: "interval";
	/** Interval in minutes (5 .. 43200). */
	readonly everyMinutes: number;
};

export type OnceSchedule = {
	readonly type: "once";
	/** Exact UTC epoch milliseconds to fire once. */
	readonly runAtMs: number;
};

export type AutomationSchedule = FixedTimeSchedule | IntervalSchedule | OnceSchedule;

export function isValidTimeZone(tz: string): boolean {
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: tz });
		return true;
	} catch {
		return false;
	}
}

export function parseTimeOfDay(raw: string): { readonly hour: number; readonly minute: number } | null {
	const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(raw.trim());
	if (!m) return null;
	return { hour: Number(m[1]), minute: Number(m[2]) };
}

type ZonedParts = {
	readonly year: number;
	readonly month: number;
	readonly day: number;
	readonly hour: number;
	readonly minute: number;
	readonly second: number;
	readonly weekday: number;
};

const WEEKDAY_MAP: Readonly<Record<string, number>> = {
	Sun: 0,
	Mon: 1,
	Tue: 2,
	Wed: 3,
	Thu: 4,
	Fri: 5,
	Sat: 6,
};

export function zonedPartsOf(utcMs: number, timeZone: string): ZonedParts {
	const fmt = new Intl.DateTimeFormat("en-US", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		weekday: "short",
		hourCycle: "h23",
	});
	const parts = fmt.formatToParts(new Date(utcMs));
	const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
	const rawHour = Number(get("hour"));
	return {
		year: Number(get("year")),
		month: Number(get("month")),
		day: Number(get("day")),
		hour: rawHour === 24 ? 0 : rawHour,
		minute: Number(get("minute")),
		second: Number(get("second")),
		weekday: WEEKDAY_MAP[get("weekday")] ?? 0,
	};
}

/** Converts wall-clock (year, month 1..12, day, hour, minute) in `timeZone` to UTC epoch ms (DST-safe). */
export function zonedWallClockToUtcMs(
	wall: {
		readonly year: number;
		readonly month: number;
		readonly day: number;
		readonly hour: number;
		readonly minute: number;
	},
	timeZone: string,
): number {
	const targetWallUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, 0, 0);
	// Iteratively refine offset twice to converge accurately across DST transitions.
	let guess = targetWallUtc;
	for (let i = 0; i < 3; i++) {
		const actual = zonedPartsOf(guess, timeZone);
		const actualAsUtc = Date.UTC(
			actual.year,
			actual.month - 1,
			actual.day,
			actual.hour,
			actual.minute,
			actual.second,
			0,
		);
		const diff = targetWallUtc - actualAsUtc;
		if (diff === 0) break;
		guess += diff;
	}
	return guess;
}

/** Computes the next UTC epoch ms strictly after `afterMs` for the given schedule & IANA timezone. Returns null if never. */
export function computeNextRunAt(schedule: AutomationSchedule, timeZone: string, afterMs: number): number | null {
	const tz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_PRIMARY_TZ;
	if (schedule.type === "once") {
		return schedule.runAtMs > afterMs ? schedule.runAtMs : null;
	}
	if (schedule.type === "interval") {
		const mins = Math.max(5, Math.min(43_200, Math.round(schedule.everyMinutes)));
		return afterMs + mins * 60_000;
	}

	const tod = parseTimeOfDay(schedule.timeOfDay);
	if (!tod) return null;
	const allowedDays =
		schedule.weekdays.length > 0
			? new Set(schedule.weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
			: null;

	const start = zonedPartsOf(afterMs, tz);
	// Scan up to 14 local calendar days forward to find the next matching weekday + wall-clock time strictly > afterMs.
	for (let offsetDays = 0; offsetDays <= 14; offsetDays++) {
		const probe = new Date(Date.UTC(start.year, start.month - 1, start.day + offsetDays, 12, 0, 0));
		const wall = {
			year: probe.getUTCFullYear(),
			month: probe.getUTCMonth() + 1,
			day: probe.getUTCDate(),
			hour: tod.hour,
			minute: tod.minute,
		};
		const candidateUtc = zonedWallClockToUtcMs(wall, tz);
		if (candidateUtc <= afterMs) continue;
		const resolved = zonedPartsOf(candidateUtc, tz);
		if (allowedDays !== null && !allowedDays.has(resolved.weekday)) continue;
		return candidateUtc;
	}
	return null;
}

/** Formats a UTC timestamp clearly in a specific timezone with short TZ abbreviation (e.g. "Thu, 09:00 AEDT"). */
export function formatTimestampInZone(utcMs: number, timeZone: string): string {
	const tz = isValidTimeZone(timeZone) ? timeZone : "UTC";
	return new Intl.DateTimeFormat("en-AU", {
		timeZone: tz,
		weekday: "short",
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
		timeZoneName: "short",
	}).format(new Date(utcMs));
}

/** Converts an HH:MM wall-clock time from `fromTz` into `toTz` for today (accounting for live DST). */
export function convertTimeOfDayBetweenZones(
	timeOfDay: string,
	fromTz: string,
	toTz: string,
	referenceMs: number = Date.now(),
): { readonly timeOfDay: string; readonly dayDelta: -1 | 0 | 1; readonly tzAbbr: string } | null {
	const tod = parseTimeOfDay(timeOfDay);
	if (!tod) return null;
	const src = isValidTimeZone(fromTz) ? fromTz : DEFAULT_PRIMARY_TZ;
	const dst = isValidTimeZone(toTz) ? toTz : DEFAULT_SECONDARY_TZ;
	const refSrc = zonedPartsOf(referenceMs, src);
	const utc = zonedWallClockToUtcMs(
		{ year: refSrc.year, month: refSrc.month, day: refSrc.day, hour: tod.hour, minute: tod.minute },
		src,
	);
	const dstParts = zonedPartsOf(utc, dst);
	const srcDayIndex = Math.floor(Date.UTC(refSrc.year, refSrc.month - 1, refSrc.day) / 86_400_000);
	const dstDayIndex = Math.floor(Date.UTC(dstParts.year, dstParts.month - 1, dstParts.day) / 86_400_000);
	const rawDelta = dstDayIndex - srcDayIndex;
	const dayDelta: -1 | 0 | 1 = rawDelta < 0 ? -1 : rawDelta > 0 ? 1 : 0;

	const tzNamePart =
		new Intl.DateTimeFormat("en-US", { timeZone: dst, timeZoneName: "short" })
			.formatToParts(new Date(utc))
			.find((p) => p.type === "timeZoneName")?.value ?? dst;

	return {
		timeOfDay: `${String(dstParts.hour).padStart(2, "0")}:${String(dstParts.minute).padStart(2, "0")}`,
		dayDelta,
		tzAbbr: tzNamePart,
	};
}

export const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function describeWeekdays(weekdays: readonly number[]): string {
	if (weekdays.length === 0 || weekdays.length === 7) return "Every day";
	const sorted = [...new Set(weekdays)].sort((a, b) => a - b);
	if (sorted.length === 5 && sorted[0] === 1 && sorted[4] === 5) return "Weekdays (Mon–Fri)";
	if (sorted.length === 2 && sorted[0] === 0 && sorted[1] === 6) return "Weekends";
	return sorted.map((d) => WEEKDAY_SHORT[d] ?? String(d)).join(", ");
}
