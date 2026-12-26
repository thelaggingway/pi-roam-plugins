import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, thingPage, useAction, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useState } from "react";
import { AscendViews } from "../ascend/contract.web.ts";
import { ContextProviders, type SourceProps } from "../context-hub/contract.web.ts";
import { Anchor, Embeddings, embeddingPreset, KnowledgeSettings, messages } from "./contract.ts";
import { Retirement } from "./retirement.tsx";
import { SharedManager } from "./shared.ts";
import { SharedPanel } from "./shared.web.tsx";
import styles from "./web.module.css";

const params = {};
const read = ["book"] as const;
function Icon() {
	return (
		<svg
			aria-hidden="true"
			viewBox="0 0 24 24"
			width="18"
			height="18"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.6"
		>
			<path d="M12 6Q8 3 2 5v15q6-2 10 1 4-3 10-1V5q-6-2-10 1v15M6 9l3 1m6 0 3-1" />
		</svg>
	);
}
export default defineFacet((_, self) => {
	self.contribute(Translations, messages.translations);
	const title = messages.message("title");
	preferenceSection(self, { name: "knowledge", title, icon: Icon, component: Home });
	thingPage(self, Anchor, { title, icon: Icon, views: [], configuration: true, settings: { component: Home } });
	self.contribute(AscendViews, [
		{
			id: "knowledge",
			label: "Knowledge",
			description: "Shared cards, sources and settings",
			icon: Icon,
			order: 12,
			component: Home,
		},
	]);
	self.contribute(ContextProviders, [
		{
			id: "knowledge.pages",
			title: "Knowledge",
			description: "Browse shared titles. Inserts a citation only, not the card body.",
			category: "context",
			surfaces: ["home", "session", "acp"],
			explicit: true,
			localQuery: true,
			source: References,
		},
	]);
});
function References({ report, query }: SourceProps) {
	const h = useHeld(SharedManager, params, [] as const);
	const held = h.kind === "ready" ? h.held : undefined;
	const { overlap } = useAction(held);
	const api = held?.plain;
	const loading = h.kind === "loading";
	useEffect(() => {
		let current = true;
		if (!api) {
			report({ items: [], loading, notice: loading ? "Loading…" : "Owner access required." });
			return;
		}
		report({ items: [], loading: true });
		void overlap((ctx) => api.titles({ query: query.slice(0, 220) }, ctx)).then((r) => {
			if (!current) return;
			if (r.kind !== "done") {
				report({ items: [], notice: "Shared titles unavailable." });
				return;
			}
			report({
				items: r.value.map((p) => ({
					id: p.id,
					label: p.title,
					hint: `${p.project} · ${p.domain}`,
					text: `Knowledge: ${p.project} / ${p.title} (revision ${p.version})`,
				})),
				notice: "Shared titles only. Review before sharing.",
			});
		});
		return () => {
			current = false;
		};
	}, [api, query, report, overlap, loading]);
	return null;
}
function Home() {
	const me = useMe();
	return me?.kind === "person" && me.owner ? <Library /> : <p>Only the Pi owner can manage Knowledge.</p>;
}
function Library() {
	const h = useHeld(KnowledgeSettings, params, read);
	const held = h.kind === "ready" ? h.held : undefined;
	const action = useAction(held);
	const [view, setView] = useState<"shared" | "settings">("shared");
	if (!held) return <p>{h.kind === "failed" ? "Knowledge settings unavailable." : "Opening Knowledge…"}</p>;
	const book = held.data.book;
	const api = held.plain;
	const busy = action.pending;
	return (
		<div className={styles.shell} data-knowledge="">
			<div className={styles.content}>
				<h2>Knowledge</h2>
				{book.remaining > 0 && <Retirement />}
				<nav aria-label="Knowledge views">
					{(["shared", "settings"] as const).map((v) => (
						<button
							type="button"
							key={v}
							data-view={v}
							aria-pressed={view === v}
							disabled={busy}
							onClick={() => setView(v)}
						>
							{v === "shared" ? "Shared" : "Settings"}
						</button>
					))}
				</nav>
				<ErrorLine text={action.error} />
				{view === "shared" ? (
					<SharedPanel />
				) : (
					<>
						<details open>
							<summary>Session access &amp; WeKnora</summary>
							<label>
								<input
									type="checkbox"
									disabled={busy}
									checked={book.enabled}
									onChange={(e) => {
										const enabled = e.currentTarget.checked;
										void action.run((ctx) => api.enable({ enabled }, ctx));
									}}
								/>{" "}
								Allow exclusive owner Pi sessions to read and write shared cards
							</label>
							<p>
								Shared cards are available to authorized agents and may be indexed. This setting does not
								control Executor keys.
							</p>
							{book.enabled && (
								<label>
									<input
										type="checkbox"
										checked={book.assisted}
										disabled={busy}
										onChange={(e) => {
											const assisted = e.currentTarget.checked;
											void action.run((ctx) => api.enable({ enabled: true, assisted }, ctx));
										}}
									/>{" "}
									Suggest shared capture after verified milestones (best effort; can use extra model tokens)
								</label>
							)}
							{book.base ? (
								<>
									<p>
										WeKnora · 127.0.0.1:{book.port} / {book.base}
									</p>
									<button
										type="button"
										disabled={busy}
										onClick={() => {
											if (confirm("Forget the key and all remote links? Remote documents remain."))
												void action.run((ctx) => api.disconnect({}, ctx));
										}}
									>
										Disconnect
									</button>
								</>
							) : (
								<form
									onSubmit={(e) => {
										e.preventDefault();
										const data = new FormData(e.currentTarget);
										e.currentTarget.reset();
										void action.run((ctx) =>
											api.connect(
												{
													port: Number(data.get("port")),
													base: String(data.get("base")),
													key: String(data.get("key")),
												},
												ctx,
											),
										);
									}}
								>
									<p>
										Optional: use only a trusted WeKnora service on this host. No automatic upload. Use a
										dedicated, scoped workspace key.
									</p>
									<label>
										Loopback port
										<input type="number" name="port" required min={1024} max={65535} />
									</label>
									<label>
										Knowledge base ID
										<input name="base" required maxLength={100} />
									</label>
									<label>
										API key · Pi Secrets
										<input type="password" name="key" required autoComplete="off" />
									</label>
									<button type="submit" disabled={busy}>
										Save connector
									</button>
								</form>
							)}
						</details>
						<EmbeddingSettings connected={!!book.base} />
						<SharedPanel settings />
					</>
				)}
			</div>
		</div>
	);
}

const statusFields = ["status"] as const;
function EmbeddingSettings({ connected }: { connected: boolean }) {
	const h = useHeld(Embeddings, params, statusFields);
	const held = h.kind === "ready" ? h.held : undefined;
	const action = useAction(held);
	const [activated, setActivated] = useState(false);
	const [verified, setVerified] = useState<number>();
	if (!held) return <p>{h.kind === "failed" ? "Embedding settings unavailable." : "Loading embedding settings…"}</p>;
	const { revision, configured } = held.data.status;
	const api = held.plain;
	return (
		<details data-embedding="">
			<summary>Embedding provider · {configured ? "Key saved" : "Not configured"}</summary>
			<p>Saving or testing does not connect WeKnora or upload shared cards.</p>
			<dl>
				{Object.entries({
					Provider: embeddingPreset.provider,
					"Base URL": embeddingPreset.base,
					Model: embeddingPreset.model,
					Dimensions: embeddingPreset.dimensions,
				}).map(([label, value]) => (
					<div key={label}>
						<dt>
							<small>{label}</small>
						</dt>
						<dd style={{ margin: 0 }}>{value}</dd>
					</div>
				))}
			</dl>
			<form
				key={revision}
				onSubmit={(e) => {
					e.preventDefault();
					const key = String(new FormData(e.currentTarget).get("embeddingKey") ?? "").trim();
					if (configured && !confirm("Replace the saved Bifrost key?")) return;
					e.currentTarget.reset();
					void action.run((ctx) => api.save({ revision, key }, ctx));
				}}
			>
				<label>
					{configured ? "Replacement key" : "Bifrost virtual key"} · Pi Secrets
					<input
						name="embeddingKey"
						type="password"
						required
						maxLength={1024}
						autoComplete="off"
						spellCheck={false}
						placeholder={configured ? "Saved · enter a new key to replace" : "Restricted to this model only"}
					/>
				</label>
				<button type="submit" disabled={action.pending}>
					{configured ? "Replace key" : "Save securely"}
				</button>
			</form>
			{configured && (
				<>
					<small>
						Testing sends “Knowledge connection test” to NeuralWatt via Bifrost and may incur a small charge. Uses
						the saved key.
					</small>
					<div className={styles.row}>
						<button
							type="button"
							disabled={action.pending}
							onClick={() => {
								setVerified(undefined);
								void action.run(async (ctx) => {
									await api.test({ revision }, ctx);
									setVerified(revision);
								});
							}}
						>
							Test connection
						</button>
						<button
							type="button"
							disabled={action.pending}
							onClick={() => {
								if (confirm("Remove the key from Knowledge? This does not revoke it in Bifrost."))
									void action.run((ctx) => api.remove({ revision }, ctx));
							}}
						>
							Remove key
						</button>
					</div>
				</>
			)}
			{configured && !connected && (
				<>
					<button
						type="button"
						disabled={action.pending}
						onClick={() => {
							if (
								!confirm(
									"Copy the saved Bifrost key into local WeKnora’s encrypted model settings? This tests a synthetic orchard sentence through NeuralWatt, may incur charges and removes the test document. No shared cards are sent. Disconnecting or replacing your Pi key will NOT revoke the copy in WeKnora.",
								)
							)
								return;
							void action.run(async (ctx) => {
								await api.activateLite({ revision }, ctx);
								setActivated(true);
							});
						}}
					>
						Connect &amp; verify WeKnora Lite
					</button>
					<small>
						Requires the local Lite setup service on this host and a modern sk-bf- key. Copies the key to WeKnora.
						No automatic publishing.
					</small>
				</>
			)}
			{connected && (
				<p>
					{activated ? "Lite retrieval verified. " : ""}WeKnora connected. Manage the connector in Session access
					&amp; WeKnora. Changing this key does not change WeKnora’s copy.
				</p>
			)}
			<output>
				{action.pending ? "Working…" : verified === revision ? "Connection verified · 4,096 dimensions." : null}
			</output>
			<ErrorLine text={action.error} />
		</details>
	);
}
