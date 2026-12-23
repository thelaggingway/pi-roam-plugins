// Worker facet for `vision`:
// Exposes `vision__inspect_image` so text-only models (DeepSeek, GLM, Qwen, etc.) can inspect screenshots,
// diagrams, and UI images on local or InstaBox VM machines via any vision-capable model available in Pi Roam.

import path from "node:path";
import { bool, contribute, defineFacet, int, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { type Api, defineExtension, type Model } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { DEFAULT_VISION_MAX_BYTES, type VisionConfig, VisionSettings } from "./contract.ts";
import { visionPlugin } from "./plugin.ts";

const MIME_BY_EXT: Readonly<Record<string, string>> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".gif": "image/gif",
};

/** Selects the configured preferred vision model or auto-picks the first vision-capable model from `available`. */
export function selectVisionModel(available: readonly Model<Api>[], preferredModel: string): Model<Api> | undefined {
	const visionCapable = available.filter((m) => Array.isArray(m.input) && m.input.includes("image"));
	if (visionCapable.length === 0) return undefined;
	const pref = preferredModel.trim().toLowerCase();
	if (pref !== "") {
		const exact = visionCapable.find(
			(m) => `${m.provider}/${m.id}`.toLowerCase() === pref || m.id.toLowerCase() === pref,
		);
		if (exact) return exact;
		const partial = visionCapable.find(
			(m) => `${m.provider}/${m.id}`.toLowerCase().includes(pref) || m.name.toLowerCase().includes(pref),
		);
		if (partial) return partial;
	}
	return visionCapable[0];
}

export function mimeTypeForImagePath(filePath: string): string | undefined {
	return MIME_BY_EXT[path.extname(filePath).toLowerCase()];
}

const visionNamespace = {
	name: "vision",
	description:
		"Inspect image files and screenshots using a vision-capable model configured in Pi Roam. Ideal when the current chat model is text-only.",
};

export default defineFacet((host) => {
	contribute(host, visionPlugin.id("tools"), (self) => {
		const settings = self.get(VisionSettings, {});
		let currentConfig: VisionConfig = { preferredModel: "", maxBytes: DEFAULT_VISION_MAX_BYTES };
		self.on(settings.config, (ev) => {
			if (ev.kind === "value") currentConfig = ev.value;
		});

		const tools = [
			defineTool({
				name: "vision__inspect_image",
				scope: "main",
				description:
					"Read an image file (PNG, JPEG, WebP, GIF) from the session's current machine (local or InstaBox VM) and ask a vision-capable model to describe or analyze it.",
				parameters: obj({
					path: str({ min: 1, max: 1000 }),
					prompt: opt(str({ max: 4000 })),
					model: opt(str({ max: 200 })),
				}),
				structuredOutputSchema: obj({
					ok: bool(),
					model: str(),
					mimeType: str(),
					bytes: int(),
					description: str(),
					error: str(),
				}),
				replay: "safe",
				execute: async ({ path: imagePath, prompt, model: modelOverride }, api, context) => {
					const env = api.env;
					if (!env) {
						return answered({
							ok: false,
							model: "",
							mimeType: "",
							bytes: 0,
							description: "",
							error: "No execution environment is attached to this conversation.",
						});
					}
					const mimeType = mimeTypeForImagePath(imagePath);
					if (!mimeType) {
						return answered({
							ok: false,
							model: "",
							mimeType: "",
							bytes: 0,
							description: "",
							error: "Unsupported image extension. Supported: .png, .jpg, .jpeg, .webp, .gif.",
						});
					}
					const readRes = await env.readBinaryFile(imagePath, context);
					if (!readRes.ok) {
						return answered({
							ok: false,
							model: "",
							mimeType,
							bytes: 0,
							description: "",
							error: `Could not read image: ${readRes.error.message}`,
						});
					}
					const bytes = readRes.value;
					if (bytes.byteLength === 0 || bytes.byteLength > currentConfig.maxBytes) {
						return answered({
							ok: false,
							model: "",
							mimeType,
							bytes: bytes.byteLength,
							description: "",
							error: `Image size (${bytes.byteLength} bytes) exceeds limit (${currentConfig.maxBytes} bytes).`,
						});
					}

					const available = await api.models.getAvailable(undefined, { signal: context.abortSignal });
					const chosen = selectVisionModel(available, modelOverride?.trim() || currentConfig.preferredModel);
					if (!chosen) {
						return answered({
							ok: false,
							model: "",
							mimeType,
							bytes: bytes.byteLength,
							description: "",
							error: "No vision-capable model is available in this session. Configure a multimodal provider in Pi Roam Settings.",
						});
					}

					const base64 = Buffer.from(bytes).toString("base64");
					const question =
						prompt?.trim() ||
						"Describe this image accurately and thoroughly, including all visible text, UI layout, errors, and key visual details.";

					const stream = api.models.streamSimple(
						chosen,
						{
							systemPrompt:
								"You are a precise visual inspection assistant. Report exactly what you see in the image, quoting visible text, error messages, and UI issues accurately without guessing.",
							messages: [
								{
									role: "user",
									content: [
										{ type: "text", text: question },
										{ type: "image", data: base64, mimeType },
									],
									timestamp: Date.now(),
								},
							],
						},
						{ signal: context.abortSignal },
					);
					const answer = await stream.result();
					const text = answer.content
						.filter((part): part is { type: "text"; text: string } => part.type === "text")
						.map((part) => part.text)
						.join("\n")
						.trim();

					if (answer.stopReason === "error" || (text === "" && answer.errorMessage)) {
						return answered({
							ok: false,
							model: `${chosen.provider}/${chosen.id}`,
							mimeType,
							bytes: bytes.byteLength,
							description: "",
							error: answer.errorMessage || "Vision model request failed.",
						});
					}

					return answered({
						ok: true,
						model: `${chosen.provider}/${chosen.id}`,
						mimeType,
						bytes: bytes.byteLength,
						description: text,
						error: "",
					});
				},
			}),
		];

		const extension = defineExtension({
			name: "vision",
			namespace: visionNamespace,
			tools,
		});
		self.contribute(HarnessPlugins, [extension]);
	});
});
