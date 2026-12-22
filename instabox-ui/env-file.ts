// A pasted .env file as names and values: comments and blank lines skipped, `export ` and one pair of quotes dropped.

export type EnvFile = { readonly values: Readonly<Record<string, string>>; readonly bad: readonly number[] };

/** `bad`: the lines, from 1, that are no assignment; nothing of them is guessed. */
export function readEnv(text: string): EnvFile {
	const values: Record<string, string> = {};
	const bad: number[] = [];
	for (const [at, raw] of text.split(/\r?\n/).entries()) {
		const line = raw.trim();
		if (line === "" || line.startsWith("#")) continue;
		const found = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
		if (found === null) {
			bad.push(at + 1);
			continue;
		}
		const [, name, value] = found as unknown as [string, string, string];
		const quoted = /^(["'])(.*)\1$/.exec(value);
		// A double-quoted value has its line breaks written out; a bare one ends at a comment.
		values[name] =
			quoted === null
				? value.replace(/\s+#.*$/, "")
				: quoted[1] === '"'
					? quoted[2]!.replaceAll("\\n", "\n").replaceAll('\\"', '"')
					: quoted[2]!;
	}
	return { values, bad };
}

/** The hosts an AI provider's key goes to, as the CLI's `--ai` has them. */
export const AI_HOSTS = {
	Anthropic: "api.anthropic.com",
	OpenAI: "api.openai.com",
	Gemini: "generativelanguage.googleapis.com",
	OpenRouter: "openrouter.ai",
} as const;

/** Names typed with commas, spaces or lines between them, each once. */
export function words(text: string): string[] {
	return [...new Set(text.split(/[\s,]+/).filter((word) => word !== ""))];
}

/** `key=value` words as an object; `undefined` where one has no `=`. */
export function labelsIn(text: string): Record<string, string> | undefined {
	const pairs = words(text).map((word) => /^([^=]+)=(.*)$/.exec(word));
	if (pairs.some((pair) => pair === null)) return undefined;
	return Object.fromEntries(pairs.map((pair) => [pair![1]!, pair![2]!]));
}
