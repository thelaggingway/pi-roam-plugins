// Keep recency order. Stop after enough matches, even in a long paged session list.
export function directoryRows<T extends { readonly name: string }>(
	rows: readonly T[],
	words: readonly string[],
	note?: (row: T) => string,
): readonly T[] {
	if (words.length === 0) return rows.slice(0, 4);
	const matches: T[] = [];
	for (const row of rows) {
		const text = `${row.name} ${note?.(row) ?? ""}`.toLowerCase();
		if (words.every((word) => text.includes(word))) matches.push(row);
		if (matches.length === 12) break;
	}
	return matches;
}
