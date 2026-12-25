import { embeddingPreset } from "./contract.ts";

// The server, not an RPC argument, selects the only destination for this secret.
export async function testEmbedding(key: string, send: typeof fetch = fetch) {
	const { base, model, dimensions } = embeddingPreset;
	const response = await send(`${base}/embeddings`, {
		method: "POST",
		redirect: "error",
		signal: AbortSignal.timeout(20000),
		headers: { "Content-Type": "application/json", "x-bf-vk": key, Authorization: `Bearer ${key}` },
		body: JSON.stringify({ model, input: ["Knowledge connection test"] }),
	});
	if (!response.ok || !response.body) {
		await response.body?.cancel();
		throw Error("Gateway unavailable.");
	}
	const reader = response.body.getReader();
	const chunks = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.length;
		if (size > 512 * 1024) {
			await reader.cancel();
			throw Error("Response too large.");
		}
		chunks.push(value);
	}
	const result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
	const vector = result?.data?.[0]?.embedding;
	if (
		result?.error ||
		!Array.isArray(result?.data) ||
		result.data.length !== 1 ||
		!Array.isArray(vector) ||
		vector.length !== dimensions ||
		!vector.every(Number.isFinite) ||
		!vector.some((n: number) => n !== 0)
	)
		throw Error("Invalid vector.");
}
