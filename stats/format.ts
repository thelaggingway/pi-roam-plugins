// Figures as text.

/** Tokens, compact from 10,000: 950, 6,406, 12.4K, 1.05M. */
export function tokens(count: number): string {
	if (count < 10_000) return Math.round(count).toLocaleString("en-US");
	if (count < 1_000_000) return `${trimmed(count / 1000)}K`;
	return `${trimmed(count / 1_000_000, 2)}M`;
}

/** Dollars with the digits a small amount needs: $0.000184, $0.0123, $1.24. */
export function money(dollars: number): string {
	if (dollars === 0) return "$0";
	if (dollars >= 1) return `$${dollars.toFixed(2)}`;
	if (dollars >= 0.01) return `$${dollars.toFixed(4)}`;
	return `$${dollars.toFixed(6)}`;
}

/** Dollars on an axis: a round step, no trailing zeros. */
export function axisMoney(dollars: number): string {
	return `$${trimmed(dollars, 8)}`;
}

/** A time: 85 ms, 1.2 s, 2m 05s. */
export function duration(ms: number): string {
	if (ms < 1000) return `${Math.round(ms)} ms`;
	if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
	const seconds = Math.round(ms / 1000);
	return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/** A share: <0.1%, 0.6%, 94%. */
export function percent(share: number): string {
	const value = share * 100;
	if (value > 0 && value < 0.1) return "<0.1%";
	return value < 10 ? `${trimmed(value)}%` : `${Math.round(value)}%`;
}

export function speed(tokensPerSecond: number): string {
	return `${tokensPerSecond < 10 ? tokensPerSecond.toFixed(1) : Math.round(tokensPerSecond)} tok/s`;
}

/** `value` as `format` says, a dash for none. */
export function orDash(value: number | undefined, format: (value: number) => string): string {
	return value === undefined ? "–" : format(value);
}

function trimmed(value: number, digits = 1): string {
	return String(Number(value.toFixed(digits)));
}
