// Ascend native main thread only. Match the raw spelling, not URL-normalized paths.
export const sessionIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function existingSession(url: string, origin: string): string | undefined {
	const prefix = `${origin}/-/session/`;
	if (!/^https?:\/\//.test(origin) || !url.startsWith(prefix)) return;
	const id = url.slice(prefix.length).replace(/\?app=ascend\.app$/, "");
	return sessionIdPattern.test(id) ? id : undefined;
}
