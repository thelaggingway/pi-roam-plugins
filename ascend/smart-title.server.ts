import type { Ctx, PersonId, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import { Presets } from "../composer/presets.ts";
import { TITLE_MODEL, type TitleModel } from "./smart-title.ts";

/** Use a person-scoped root after checking session access. Never assume the default @qwen (Coralbricks). */
export async function resolveTitleModel(root: Ctx<PiRoamPrincipal>, person: PersonId): Promise<TitleModel | undefined> {
	if (root.principal?.kind !== "person" || root.principal.person !== person) return undefined;
	try {
		const pref = await root.get(MyPreferences, { key: Presets.name });
		try {
			const matches = readPreferenceValue(Presets, pref.current.value).filter((p) => p.alias === "qwen4-bless");
			const preset = matches[0];
			if (matches.length !== 1 || preset?.model !== TITLE_MODEL || preset.provider.startsWith("acp:"))
				return undefined;
			return { provider: preset.provider, model: preset.model };
		} finally {
			pref.release();
		}
	} catch {
		return undefined;
	}
}
