import { ErrorLine, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { KnowledgeSettings, type Review } from "./contract.ts";

const params = {};
const states = {
	current: "Already shared",
	history: "Already in shared history · preserve the newer card",
	conflict: "Different shared revision or matching source · reconcile first",
	missing: "No shared match",
	blocked: "Not eligible for import",
};
// This component disappears when the last old row is retired. Nothing is read on mount.
export function Retirement() {
	const h = useHeld(KnowledgeSettings, params, [] as const);
	const held = h.kind === "ready" ? h.held : undefined;
	const action = useAction(held);
	const [review, setReview] = useState<Review>();
	const [message, setMessage] = useState("");
	if (!held) return null;
	const api = held.plain;
	async function check() {
		const r = await action.run((ctx) => api.reviewLegacy({}, ctx));
		setReview(r.kind === "done" ? r.value : undefined);
	}
	return (
		<section data-retirement="">
			<h3>One-time Knowledge cleanup</h3>
			<p>
				Check for existing shared copies before removing old entries. Checking does not send content to other
				services. No new entries can be saved here.
			</p>
			<button type="button" disabled={action.pending} onClick={() => void check()}>
				Compare with shared Knowledge
			</button>
			{message && <output>{message}</output>}
			<ErrorLine text={action.error} />
			{review?.items.map((item) => (
				<Entry
					key={`${review.generation}:${item.id}:${item.match}`}
					item={item}
					busy={action.pending}
					run={async (op) => {
						const ref = { generation: review.generation, id: item.id, draft: item.draft };
						setMessage("");
						if ("source" in op) {
							const r = await action.run((ctx) =>
								api.importLegacy({ ...ref, source: op.source, verified: true }, ctx),
							);
							if (r.kind !== "done") {
								setMessage("Check shared Knowledge before retrying.");
								return;
							}
							setMessage(
								`Shared revision ${r.value.version} saved · ${r.value.indexed ? "indexed" : "indexing not confirmed"}. Verify the shared copy before removal.`,
							);
						} else {
							const r = await action.run((ctx) =>
								api.retireLegacy({ ...ref, title: item.title, discard: op.discard }, ctx),
							);
							if (r.kind !== "done") return;
							setMessage("Old entry removed.");
						}
						setReview(undefined);
						await check();
					}}
				/>
			))}
		</section>
	);
}
function Entry({
	item,
	busy,
	run,
}: {
	item: Review["items"][number];
	busy: boolean;
	run: (op: { source: string } | { discard: boolean }) => Promise<void>;
}) {
	const [source, setSource] = useState(
		/^https:\/\/app\.notion\.com\/p\/[0-9a-f]{32}$/.test(item.source) ? item.source : "",
	);
	const [verified, setVerified] = useState(false);
	const [title, setTitle] = useState("");
	const discard = item.versions > 0 || !["current", "history"].includes(item.match);
	return (
		<details>
			<summary>
				{item.project} · {item.title} · {states[item.match]}
			</summary>
			<p>
				{item.draft ? "Unapproved draft" : item.domain} · {item.source}
			</p>
			<p style={{ whiteSpace: "pre-wrap" }}>{item.body}</p>
			{item.linked && (
				<p>
					Previously linked or pending in WeKnora. Check for an existing remote copy. Removal here does not delete
					external copies.
				</p>
			)}
			{item.match === "missing" && item.body.length <= 900 && (
				<>
					<label>
						Verified Notion report
						<input
							type="url"
							placeholder="https://app.notion.com/p/…"
							value={source}
							onChange={(e) => {
								setSource(e.currentTarget.value);
								setVerified(false);
							}}
						/>
					</label>
					<label>
						<input type="checkbox" checked={verified} onChange={(e) => setVerified(e.currentTarget.checked)} />I
						verified the Current report contains this exact summary. It is safe for all authorized agents and the
						configured index.
					</label>
					<button
						type="button"
						disabled={busy || !verified || !/^https:\/\/app\.notion\.com\/p\/[0-9a-f]{32}$/.test(source)}
						onClick={() => void run({ source })}
					>
						Import into shared Knowledge
					</button>
				</>
			)}
			{item.match === "missing" && item.body.length > 900 && (
				<p>Verify a shorter Notion summary and save it as a shared card first.</p>
			)}
			{discard && (
				<label>
					Type the exact title to permanently discard this entry and {item.versions} older revisions. Unmatched
					material will be lost.
					<input value={title} onChange={(e) => setTitle(e.currentTarget.value)} />
				</label>
			)}
			<button
				type="button"
				disabled={busy || (discard && title !== item.title)}
				onClick={() => void run({ discard })}
			>
				{discard ? "Permanently discard old entry" : "Remove old copy only"}
			</button>
		</details>
	);
}
