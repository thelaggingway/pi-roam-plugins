import { redactSecrets } from "../acp/acp/redact.ts";

const clean = (text: string, n: number) => redactSecrets(text).replace(/\s+/gu, " ").trim().slice(0, n).toWellFormed();
// Keep uniformly spaced checkpoints, halving the sample whenever its capacity is reached.
// Only completed plain-text pairs enter this buffer. Never persist conversation text.
export function labelSampler() {
	let count = 0,
		stride = 1,
		latest = "";
	let points: { index: number; text: string }[] = [];
	return {
		add(request: string, reply: string) {
			if (!request.trim() || !reply.trim()) return;
			const index = count++;
			latest = `Q: ${clean(request, 380)}\nA: ${clean(reply, 320)}`;
			if (index % stride) return;
			if (points.length === 12) {
				stride *= 2;
				points = points.filter((p) => p.index % stride === 0);
			}
			points.push({
				index,
				text:
					index === 0
						? `Q: ${clean(request, 360)}\nA: ${clean(reply, 110)}`
						: `Q: ${clean(request, 148)}\nA: ${clean(reply, 116)}`,
			});
		},
		render(name: string) {
			if (!count) return "";
			const lines = [`Title: ${clean(name, 110)}`];
			if (count > 1) lines.push(`Opening ${points[0]?.text}`);
			const middle = points.filter((p) => p.index > 0 && p.index < count - 1);
			for (const fraction of [1 / 3, 2 / 3]) {
				const target = (count - 1) * fraction;
				const hit = middle.reduce<(typeof middle)[number] | undefined>(
					(best, p) => (!best || Math.abs(p.index - target) < Math.abs(best.index - target) ? p : best),
					undefined,
				);
				if (hit) {
					lines.push(`Earlier ${hit.text}`);
					middle.splice(middle.indexOf(hit), 1);
				}
			}
			lines.push(`Latest ${latest}`);
			return lines.join("\n").slice(0, 2000).toWellFormed();
		},
	};
}
