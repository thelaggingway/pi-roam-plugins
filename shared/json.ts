// Another service's JSON read as a trust boundary: every read has a fallback, nothing throws.

export type Json = Readonly<Record<string, unknown>>;

export function record(value: unknown): Json {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
}

export function list(value: unknown): readonly Json[] {
	return Array.isArray(value) ? value.map(record) : [];
}

export function text(value: unknown): string {
	return typeof value === "string" ? value : "";
}

export function number(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
