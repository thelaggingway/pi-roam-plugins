import { arr, bool, obj, oneOf, type Static, str } from "@earendil-works/pi-roam/v1";
import { sessionIdPattern } from "./existing.ts";
export const Proposal = obj({
	id: str(),
	action: oneOf("launch", "read", "send", "stop", "existing"),
	name: str(),
	preset: str(),
	text: str(),
	child: str(),
});
export type Proposal = Static<typeof Proposal>;
export const DelegationInfo = obj({
	active: bool(),
	pending: arr(Proposal),
	children: arr(
		obj({ handle: str(), kind: str(), id: str(), workspace: str(), name: str(), preset: str(), busy: bool() }),
	),
});
export type DelegationInfo = Static<typeof DelegationInfo>;
export const maxChildren = 4;
// Never treat arbitrary object keys, transcript text, or an @ reference as an instruction.
export function proposal(raw: unknown, id: string): Proposal | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const { action, name, preset, text, child } = raw as Record<string, unknown>;
	const match = (value: unknown, max: number): value is string =>
		typeof value === "string" &&
		value.length <= max &&
		!!value.trim() &&
		!/[\u202a-\u202e\u2066-\u2069]/u.test(value);
	if (
		action === "launch" &&
		match(name, 100) &&
		match(preset, 100) &&
		/^@?[\w.-]+$/.test(preset) &&
		match(text, 12000)
	)
		return { id, action, name, preset: preset.replace(/^@/, ""), text, child: "" };
	if (action === "existing" && match(child, 80) && sessionIdPattern.test(child) && match(text, 12000))
		return { id, action, child, text, name: "", preset: "" };
	if ((action === "read" || action === "stop" || action === "send") && match(child, 80)) {
		if (action === "send" && !match(text, 12000)) return null;
		return { id, action, child, name: "", preset: "", text: action === "send" ? String(text) : "" };
	}
	return null;
}
