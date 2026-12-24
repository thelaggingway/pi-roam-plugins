import type { AcpImage } from "./contract.ts";

export const maxFiles = 4;
export const maxBytes = 1536 * 1024;
export const maxPrompt = 200000;

export function quoteDraft(draft: string, text: string) {
	return (
		draft +
		(draft && !draft.endsWith("\n") ? "\n" : "") +
		text
			.replace(/\r\n?/g, "\n")
			.split("\n")
			.map((line) => `> ${line}`)
			.join("\n") +
		"\n\n"
	);
}

export function checkFiles(files: readonly File[]) {
	if (files.length > maxFiles || files.reduce((n, f) => n + f.size, 0) > maxBytes)
		throw new Error("Attach up to 4 files, 1.5 MiB total.");
}

export async function preparePrompt(draft: string, files: readonly File[]) {
	checkFiles(files);
	const parts = draft.trim() ? [draft.trim()] : [];
	const images: AcpImage[] = [];
	for (const file of files) {
		const name = file.name.replace(/\p{Cc}/gu, " ").slice(0, 180);
		if (!file.size) throw new Error(`${name} is empty.`);
		const bytes = new Uint8Array(await file.arrayBuffer());
		const mimeType = file.type;
		if (mimeType === "image/png" || mimeType === "image/jpeg" || mimeType === "image/webp") {
			let binary = "";
			for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
			images.push({ mimeType, data: btoa(binary) });
			parts.push(`[Image: ${name}]`);
		} else {
			if (file.type.startsWith("image/") || bytes.includes(0))
				throw new Error(`${name}: use UTF-8 text, PNG, JPEG or WebP.`);
			let content: string;
			try {
				content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
			} catch {
				throw new Error(`${name}: use UTF-8 text, PNG, JPEG or WebP.`);
			}
			parts.push(`[File: ${name}]\n${content}\n[End file]`);
		}
	}
	const text = parts.join("\n\n");
	if (text.length > maxPrompt) throw new Error("Prompt and text files exceed 200,000 characters.");
	return images.length ? { text, images } : { text };
}
