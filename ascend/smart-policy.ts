import { type SmartConfig, upgradeStarter } from "./smart-config.ts";
export function validSmart(json: string): SmartConfig | undefined {
	try {
		const x: SmartConfig = JSON.parse(json);
		if (
			(x.acp !== undefined && typeof x.acp !== "boolean") ||
			(x.engine !== undefined && (typeof x.engine !== "string" || x.engine.length > 80)) ||
			(x.model !== undefined &&
				(typeof x.model !== "object" ||
					x.model === null ||
					typeof x.model.provider !== "string" ||
					typeof x.model.model !== "string" ||
					!x.model.provider.trim() ||
					!x.model.model.trim() ||
					x.model.provider.length > 160 ||
					x.model.model.length > 160 ||
					x.model.provider.startsWith("acp:"))) ||
			typeof x.titles !== "boolean" ||
			typeof x.labels !== "boolean" ||
			!Number.isFinite(x.threshold) ||
			x.threshold < 0 ||
			x.threshold > 1 ||
			!Number.isInteger(x.limit) ||
			x.limit < 1 ||
			x.limit > 10 ||
			!Array.isArray(x.rules) ||
			x.rules.length > 64
		)
			return;
		const names = new Set<string>();
		for (const { name, description, enabled } of x.rules) {
			if (
				typeof name !== "string" ||
				!name ||
				name.trim() !== name ||
				name.length > 32 ||
				name.startsWith("#") ||
				names.has(name.toLowerCase()) ||
				typeof description !== "string" ||
				description.length > 300 ||
				typeof enabled !== "boolean"
			)
				return;
			names.add(name.toLowerCase());
		}
		return upgradeStarter(x);
	} catch {
		return;
	}
}
export function seedTitle(text: string) {
	const seed = text
		.replace(/[\s\p{Cc}]+/gu, " ")
		.trim()
		.slice(0, 100);
	return seed.replace(/[\uD800-\uDBFF]$/u, "").trimEnd();
}
const lower = (label: string) => label.toLowerCase();
export function manualChanges(previous: string[], next: string[], automatic: string[], blocked: string[]) {
	const keep = new Set(next.map(lower));
	return {
		automatic: automatic.filter((label) => keep.has(lower(label))),
		blocked: [...new Set([...blocked, ...previous.map(lower)])].filter((label) => !keep.has(label)),
	};
}
export function classifyChanges(previous: string[], automatic: string[], blocked: string[], suggested: string[]) {
	const old = new Set(automatic.map(lower));
	const manual = previous.filter((label) => !old.has(lower(label)));
	const skip = new Set([...blocked, ...manual.map(lower)]);
	const added = suggested.filter((label) => !skip.has(lower(label))).slice(0, 20 - manual.length);
	return { labels: [...manual, ...added], automatic: added };
}
