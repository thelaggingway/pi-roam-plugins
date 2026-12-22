// How Ascend looks to one person, on every device: the sidebar's design, Home's, the rows' density and the scene behind
// them. The five designs and their names are Fayeque Peerzade's Ascend, as the T3 Code fork `custom-frontend` has them.

import { bool, obj, oneOf, opt, type Static } from "@earendil-works/pi-roam/v1";
import { ascendPlugin } from "./plugin.ts";

export const DESIGNS = [
	{ key: "ridge", label: "Ridge", sidebar: "Named views", home: "Centered composer" },
	{ key: "vista", label: "Vista", sidebar: "Slim icon rail", home: "Composer beside activity" },
	{ key: "traverse", label: "Traverse", sidebar: "Two-level rail", home: "Task shortcuts" },
	{ key: "drift", label: "Drift", sidebar: "Floating timeline", home: "Visual project picker" },
	{ key: "horizon", label: "Horizon", sidebar: "Project panel", home: "Panoramic header" },
] as const;
export type Design = (typeof DESIGNS)[number]["key"];
const DesignKey = oneOf("ridge", "vista", "traverse", "drift", "horizon");

/** The backgrounds, each with the accent that suits it; `mountains` and `none` keep Ascend's own blue. */
export const SCENES = [
	{ key: "contours", label: "Contours" },
	{ key: "aurora", label: "Aurora" },
	{ key: "paper", label: "Paper" },
	{ key: "coast", label: "Coast" },
	{ key: "dusk", label: "Dusk" },
	{ key: "mountains", label: "Mountains" },
	{ key: "none", label: "None" },
] as const;
export type SceneKey = (typeof SCENES)[number]["key"];

export const LookValue = obj({
	sidebar: DesignKey,
	home: DesignKey,
	compact: bool(),
	/** On or off alone, from before there were scenes: read while `scene` was never picked. */
	scenery: bool(),
	scene: opt(oneOf("contours", "aurora", "paper", "coast", "dusk", "mountains", "none")),
	/** Every view in the sidebar, not only the primary ones; unset until pressed. */
	everyView: opt(bool()),
	allViews: bool(),
	byProject: bool(),
	/** How the sessions are put together; unset, as `byProject` says, from before there were groups. */
	sections: opt(oneOf("none", "project", "group")),
});
export type Look = Static<typeof LookValue>;

export const LookPreference = ascendPlugin.preference<Look>("look", {
	version: 1,
	schema: LookValue,
	default: { sidebar: "ridge", home: "ridge", compact: false, scenery: true, allViews: true, byProject: false },
});

export function sceneOfLook({ scene, scenery }: Look): SceneKey {
	return scene ?? (scenery ? "contours" : "none");
}

export function lookLabel({ sidebar, home }: Look): string {
	const name = (key: Design) => DESIGNS.find((one) => one.key === key)?.label ?? "Ridge";
	return sidebar === home ? name(sidebar) : `${name(sidebar)} + ${name(home)}`;
}
