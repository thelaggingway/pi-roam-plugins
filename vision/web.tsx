// Web facet for `vision`: Settings -> Vision Bridge preference section.

import { Button, Input } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, ImageIcon, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useState } from "react";
import { DEFAULT_VISION_MAX_BYTES, VisionSettings } from "./contract.ts";
import { messages } from "./messages.ts";

const READ_SETTINGS = ["config", "canConfigure"] as const;
const NO_PARAMS = {} as const;

export default defineFacet((_host, self) => {
	preferenceSection(self, {
		name: "vision",
		title: messages.message("preferencesTitle"),
		icon: ImageIcon,
		component: VisionSettingsView,
	});
	self.contribute(Translations, messages.translations);
});

function VisionSettingsView() {
	const hold = useHeld(VisionSettings, NO_PARAMS, READ_SETTINGS);
	const saved = hold.kind === "ready" ? hold.held.data.config : undefined;
	const canConfigure = hold.kind === "ready" && hold.held.data.canConfigure;
	const setConfig = hold.kind === "ready" && canConfigure ? hold.held.plain.setConfig : undefined;
	const action = useAction();

	const [modelDraft, setModelDraft] = useState("");
	const [maxMbDraft, setMaxMbDraft] = useState("10");
	const [notice, setNotice] = useState<string>();

	useEffect(() => {
		if (!saved) return;
		setModelDraft(saved.preferredModel);
		setMaxMbDraft(String(Math.max(1, Math.round(saved.maxBytes / (1024 * 1024)))));
	}, [saved]);

	const save = async () => {
		if (!setConfig) return;
		setNotice(undefined);
		const mb = Number(maxMbDraft);
		const maxBytes =
			Number.isFinite(mb) && mb >= 1 && mb <= 20 ? Math.round(mb * 1024 * 1024) : DEFAULT_VISION_MAX_BYTES;
		const res = await action.run((ctx) => setConfig({ preferredModel: modelDraft.trim(), maxBytes }, ctx));
		if (res.kind === "done") setNotice("Vision bridge settings saved.");
	};

	return (
		<div style={{ display: "grid", gap: "12px", maxWidth: "620px" }} data-vision-settings="">
			<p style={{ margin: 0, color: "var(--muted, #64748b)", fontSize: "0.9rem" }}>
				Provides <code>vision__inspect_image</code> so text-only models (DeepSeek, GLM, Qwen, etc.) can inspect
				screenshots and images on both local machines and InstaBox VMs using any vision-capable model configured in
				Pi Roam.
			</p>
			<div style={{ display: "grid", gap: "4px", fontSize: "0.88rem" }}>
				<span>Preferred vision model (leave blank for Auto)</span>
				<Input
					aria-label="Preferred vision model"
					disabled={!canConfigure}
					onChange={(e) => setModelDraft(e.currentTarget.value)}
					placeholder="Auto (first available vision model) — or e.g. gemini-2.5-flash"
					value={modelDraft}
				/>
			</div>
			<div style={{ display: "grid", gap: "4px", fontSize: "0.88rem" }}>
				<span>Max image size (MiB, 1–20)</span>
				<Input
					aria-label="Max image size in MiB"
					disabled={!canConfigure}
					onChange={(e) => setMaxMbDraft(e.currentTarget.value)}
					type="text"
					value={maxMbDraft}
				/>
			</div>
			<div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
				<Button disabled={!canConfigure || action.pending} onClick={() => void save()} type="button">
					Save
				</Button>
				{notice ? <span style={{ fontSize: "0.86rem", color: "#15803d" }}>{notice}</span> : null}
			</div>
			<ErrorLine text={action.error} />
		</div>
	);
}
