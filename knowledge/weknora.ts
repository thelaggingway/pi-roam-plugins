import type { Note } from "./contract.ts";
import { markdown } from "./library.ts";

const valid = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(id);
export function connector(port: number, base: string, key: string) {
	if (!valid(base) || !Number.isInteger(port) || port < 1024 || port > 65535 || !/^\S+$/.test(key))
		throw Error("Invalid WeKnora configuration.");
	async function request(path: string, method: string, data: unknown) {
		const response = await fetch(`http://127.0.0.1:${port}/api/v1/${path}`, {
			method,
			redirect: "error",
			signal: AbortSignal.timeout(12000),
			headers: { "X-API-Key": key, "Content-Type": "application/json" },
			body: JSON.stringify(data),
		});
		if (!response.ok || !response.body) {
			await response.body?.cancel();
			throw Error("WeKnora unavailable.");
		}
		const reader = response.body.getReader();
		let size = 0;
		const chunks = [];
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.length;
			if (size > 1024 * 1024) {
				await reader.cancel();
				throw Error("Reply too large.");
			}
			chunks.push(value);
		}
		const r = JSON.parse(Buffer.concat(chunks).toString("utf8"));
		if (r?.success !== true) throw Error("Unconfirmed response.");
		return r.data;
	}
	return {
		async publish(p: Note & { remote?: string; title: string }) {
			if (p.remote && !valid(p.remote)) throw Error("Invalid binding.");
			const r = await request(
				p.remote ? `knowledge/manual/${p.remote}` : `knowledge-bases/${base}/knowledge/manual`,
				p.remote ? "PUT" : "POST",
				{ title: `${p.project} — ${p.title}`, content: markdown(p), status: "publish" },
			);
			if (!valid(r?.id) || r.knowledge_base_id !== base || (p.remote && r.id !== p.remote))
				throw Error("Invalid receipt.");
			return r.id as string;
		},
		async completed(id: string, attempts = 4) {
			if (!valid(id)) throw Error("Invalid document.");
			for (let i = 0; i < attempts; i++) {
				if (attempts > 1) await new Promise((resolve) => setTimeout(resolve, 1000));
				const row = await request(`knowledge/${id}`, "GET", undefined);
				if (row?.knowledge_base_id !== base || row.id !== id || row.parse_status === "failed") return false;
				if (row.parse_status === "completed") return true;
			}
			return false;
		},
		async search(query: string): Promise<string[]> {
			const rows = await request("knowledge-search", "POST", { knowledge_base_ids: [base], query, match_count: 10 });
			if (!Array.isArray(rows)) throw Error("Invalid result.");
			return rows.flatMap((r) => (valid(r?.knowledge_id) ? [r.knowledge_id] : []));
		},
	};
}
