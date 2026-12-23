// Only canonical GitHub pull URLs ever cross the worker boundary or reach gh.
export const MAX_PULLS = 10;
const path =
	/https:\/\/github\.com\/([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?)\/([a-zA-Z0-9._-]{1,100})\/pull\/([1-9]\d{0,9})/g;
export function pullOf(url: string) {
	const match = url.matchAll(path).next().value;
	if (!match || match[0] !== url || match[2] === "." || match[2] === "..") return undefined;
	return { url, repo: `${match[1]}/${match[2]}`, number: Number(match[3]) };
}
export function pullsNamed(text: string): string[] {
	const urls = new Set<string>();
	for (const match of text.matchAll(path)) {
		const end = match.index + match[0].length;
		if (match.index && !/[\s(`'"<[]/.test(text[match.index - 1]!)) continue;
		if (end < text.length && !/^(?:[\s)`'">\]]|[.,:!?](?:\s|$)|[#?][\w-])/.test(text.slice(end, end + 2))) continue;
		if (pullOf(match[0])) urls.add(match[0]);
		if (urls.size === MAX_PULLS) break;
	}
	return [...urls];
}

// Deliberately don't interpret arbitrary shell programs, substitutions, pipelines, or mixed command output.
export function pullCommand(script: string) {
	if (!script.includes("gh")) return;
	const line = script
		.trim()
		.replaceAll(/\\\r?\n/g, " ")
		.replace(/^cd\s+[\w./~-]+\s+&&\s+/, "")
		// Ignore quoted prose, which can contain a link to another PR or shell punctuation.
		.replace(/\s(?:--body|--title|-b|-t)(?:=|\s+)(?:'[^']*'|"(?:[^"\\$\x60]|\\.)*")/g, " ");
	if (!/^gh\s/.test(line) || /[\r\n;&|\x60$<>]/.test(line)) return;
	const repoFlag = /(?:^|\s)(?:-R|--repo)[=\s]+([^\s]+)/;
	const repo = repoFlag.exec(line)?.[1];
	const match =
		/^gh\s+pr\s+(create|edit|ready|merge|close|reopen|checkout|review|comment|update-branch)(?:\s+([1-9]\d{0,9})(?=\s|$)|\s|$)/.exec(
			line.replace(repoFlag, ""),
		);
	if (!match) return;
	return {
		line,
		repo,
		number: match[2] ? Number(match[2]) : undefined,
		changed: ["merge", "close", "reopen", "ready", "edit"].includes(match[1]!),
	};
}
export function pullsRun(script: string, output: string) {
	const command = pullCommand(script);
	if (!command) return [];
	const { line, repo, number } = command;
	const urls = pullsNamed(line);
	// A numeric target can also be resolved with an explicit repository, without asking git for a remote.
	if (repo && number) {
		const pull = pullOf(`https://github.com/${repo}/pull/${number}`);
		if (pull) urls.push(pull.url);
	}
	return [...new Set([...urls, ...pullsNamed(output)])].slice(0, MAX_PULLS);
}

export function dueAt(row: { state: string; checkedAt: number }) {
	if (row.state === "MERGED") return Infinity;
	return row.checkedAt === 0 ? 0 : row.checkedAt + (row.state === "CLOSED" ? 60 : 5) * 60_000;
}
