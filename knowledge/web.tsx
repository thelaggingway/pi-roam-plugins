import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, thingPage, useAction, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useState } from "react";
import { AscendViews } from "../ascend/contract.web.ts";
import { ContextProviders, type SourceProps } from "../context-hub/contract.web.ts";
import {
	Anchor,
	domains,
	Embeddings,
	embeddingPreset,
	messages,
	type Note,
	Notebook,
	type Page,
	type Proposal,
} from "./contract.ts";
import { identity, markdown } from "./library.ts";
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
			description: "Browse shared titles. Inserts a citation only, not the page body.",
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
function matches(p: Note, q: string, full = true) {
	const text = `${p.title} ${p.domain} ${p.project} ${full ? `${p.body} ${p.source}` : ""}`.toLowerCase();
	return q
		.toLowerCase()
		.trim()
		.split(/\s+/)
		.every((w) => text.includes(w));
}
function Home() {
	const me = useMe();
	return me?.kind === "person" && me.owner ? <Library /> : <p>Knowledge is private to the Pi owner.</p>;
}
function exportPages(pages: Page[]) {
	const text = pages
		.map((p) => `${markdown(p)}\n\nRevision ${p.version} · ${new Date(p.at).toISOString()}`)
		.join("\n\n---\n\n");
	const url = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
	const a = document.createElement("a");
	a.href = url;
	a.download = "knowledge.md";
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function Library() {
	const h = useHeld(Notebook, params, read);
	const held = h.kind === "ready" ? h.held : undefined;
	const action = useAction(held);
	const [query, setQuery] = useState("");
	const [domain, setDomain] = useState("");
	const [view, setView] = useState<"shared" | "private" | "settings">("shared");
	const [review, setReview] = useState(false);
	const [rank, setRank] = useState<string[]>();
	const [editing, setEditing] = useState<Page | Proposal | "new">();
	if (!held) return <p>{h.kind === "failed" ? "Notebook unavailable." : "Opening Knowledge…"}</p>;
	const book = held.data.book;
	const api = held.plain;
	const busy = action.pending;
	const active = editing === "new" ? undefined : editing;
	const draft = active && "base" in active ? active : undefined;
	const prior = active ? book.pages.find((p) => identity(p) === identity(active)) : undefined;
	const results = rank
		? rank.flatMap((id) => book.pages.filter((p) => p.id === id))
		: book.pages.filter((p) => matches(p, query));
	const pages = results.filter((p) => !domain || p.domain === domain);
	return (
		<div className={styles.shell} data-knowledge="">
			<div className={styles.content}>
				<h2>Knowledge</h2>
				<nav aria-label="Knowledge views">
					{(["shared", "private", "settings"] as const).map((v) => (
						<button
							type="button"
							key={v}
							data-view={v}
							aria-pressed={view === v}
							disabled={!!editing || busy}
							onClick={() => setView(v)}
						>
							{v === "shared" ? "Shared" : v === "private" ? `Private · ${book.pages.length}` : "Settings"}
						</button>
					))}
				</nav>
				<ErrorLine text={action.error} />
				{view === "shared" ? (
					<SharedPanel />
				) : view === "private" ? (
					<>
						<header>
							<small>PRIVATE · Only saved here when you choose. Not available to agents.</small>
							<button type="button" disabled={!!editing} onClick={() => setEditing("new")}>
								+ New private page
							</button>
						</header>
						<ErrorLine text={action.error} />
						{editing ? (
							<form
								key={active?.id ?? "new"}
								onSubmit={(e) => {
									e.preventDefault();
									const data = new FormData(e.currentTarget);
									const value = (k: string) => String(data.get(k) ?? "");
									const note = {
										domain: active?.domain ?? (value("domain") as Note["domain"]),
										title: active?.title ?? value("title"),
										project: active?.project ?? value("project"),
										body: value("body"),
										source: value("source"),
									};
									void action
										.run((ctx) =>
											api.save(
												{
													note,
													base: active ? ("base" in active ? active.base : active.version) : 0,
													...(draft ? { draft: draft.id } : active ? { original: active.id } : {}),
												},
												ctx,
											),
										)
										.then((r) => {
											if (r.kind === "done") {
												setEditing(undefined);
												setReview(false);
												setRank(undefined);
												setQuery("");
												setDomain("");
											}
										});
								}}
							>
								<h3>{draft ? "Review proposal" : active ? "Edit page" : "New page"}</h3>
								{draft && (
									<small>
										Unverified · proposed by session {draft.session}. Check facts and source before approval.
									</small>
								)}
								{draft && prior && (
									<details open>
										<summary>Current page · v{prior.version}</summary>
										<pre>{prior.body}</pre>
										<small>{prior.source}</small>
									</details>
								)}
								{active ? (
									<b>
										{active.domain} / {active.project} / {active.title}
									</b>
								) : (
									<>
										<label>
											Domain
											<select name="domain">
												{domains.map((d) => (
													<option key={d}>{d}</option>
												))}
											</select>
										</label>
										<label>
											Project
											<input name="project" required maxLength={72} />
										</label>
										<label>
											Title
											<input name="title" required maxLength={120} />
										</label>
									</>
								)}
								<label>
									Content · Markdown
									<textarea name="body" required maxLength={6000} rows={9} defaultValue={active?.body} />
								</label>
								<label>
									Source · document, commit or reference
									<input name="source" maxLength={400} required defaultValue={active?.source} />
								</label>
								<small>Do not store credentials. Saves locally; does not publish.</small>
								{draft && ((prior?.version ?? 0) !== draft.base || prior?.id !== draft.original) ? (
									<p>Outdated proposal. Compare and manually edit the current page instead.</p>
								) : (
									<button disabled={busy} type="submit">
										{draft ? "Approve page" : "Save page"}
									</button>
								)}
								<button type="button" disabled={busy} onClick={() => setEditing(undefined)}>
									Cancel
								</button>
							</form>
						) : (
							<>
								<nav>
									<button type="button" aria-pressed={!review} onClick={() => setReview(false)}>
										Pages · {book.pages.length}
									</button>
									<button type="button" aria-pressed={review} onClick={() => setReview(true)}>
										Review · {book.drafts.length}
									</button>
								</nav>
								{review ? (
									<>
										{book.drafts.length === 0 && <p>No pending suggestions.</p>}
										{book.drafts.map((d) => (
											<article key={d.id}>
												<small>
													{d.domain} / {d.project}
												</small>
												<h3>{d.title}</h3>
												<button type="button" onClick={() => setEditing(d)}>
													Review
												</button>{" "}
												<button
													type="button"
													disabled={busy}
													onClick={() => void action.run((ctx) => api.dismiss({ id: d.id }, ctx))}
												>
													Dismiss
												</button>
											</article>
										))}
									</>
								) : (
									<>
										<div className={styles.row}>
											<input
												type="search"
												aria-label="Search pages"
												placeholder="Search pages and sources"
												maxLength={220}
												value={query}
												disabled={busy}
												onChange={(e) => {
													setQuery(e.currentTarget.value);
													setRank(undefined);
												}}
											/>
											<select
												aria-label="Filter domain"
												value={domain}
												onChange={(e) => setDomain(e.currentTarget.value)}
											>
												<option value="">All domains</option>
												{domains.map((d) => (
													<option key={d}>{d}</option>
												))}
											</select>
										</div>
										{book.base && (
											<button
												type="button"
												disabled={busy || !query.trim()}
												onClick={() => {
													if (rank) setRank(undefined);
													else
														void action
															.run((ctx) => api.search({ query }, ctx))
															.then((r) => {
																if (r.kind === "done") setRank(r.value.pages.map((p) => p.id));
															});
												}}
											>
												{rank ? "Return to local results" : "Send query to WeKnora"}
											</button>
										)}
										{!pages.length && (
											<p>
												{book.pages.length
													? "No matching pages."
													: "Start with a decision, playbook or project fact. Each page keeps its source and recent revisions."}
											</p>
										)}
										{pages.map((p) => (
											<details key={p.id}>
												<summary>
													<small>
														{p.domain} / {p.project} · v{p.version}
													</small>
													<b>{p.title}</b>
												</summary>
												<pre>{p.body}</pre>
												<p>Source: {p.source}</p>
												<small>
													{new Date(p.at).toLocaleString()} {p.session && `· proposed by ${p.session}`}
												</small>
												{p.history.map((v) => (
													<details key={v.version}>
														<summary>
															Revision {v.version} · {new Date(v.at).toLocaleDateString()}
														</summary>
														<pre>{v.body}</pre>
														<small>{v.source}</small>
													</details>
												))}
												<nav>
													<button
														type="button"
														disabled={busy || !!p.pending}
														onClick={() => setEditing(p)}
													>
														Edit
													</button>
													{book.base && (
														<button
															type="button"
															disabled={busy || p.synced === p.version}
															onClick={() => {
																const ref = { id: p.id, version: p.version };
																if (p.pending) {
																	if (
																		confirm(
																			"Check WeKnora first. Unlocking does not undo a write. Retrying an unconfirmed creation could duplicate it.",
																		)
																	)
																		void action.run((ctx) => api.unlock(ref, ctx));
																} else if (
																	confirm(
																		`Send the approved page and source to WeKnora ${book.base}? This may invoke configured models and replace the linked document.`,
																	)
																)
																	void action.run((ctx) => api.publish(ref, ctx));
															}}
														>
															{p.pending
																? "Check delivery / unlock"
																: p.synced === p.version
																	? "Published"
																	: p.remote
																		? "Update WeKnora"
																		: "Publish to WeKnora"}
														</button>
													)}
													<button
														type="button"
														disabled={busy || !!p.pending}
														onClick={() => {
															if (confirm("Delete local page and history? WeKnora copies will remain."))
																void action.run((ctx) =>
																	api.remove({ id: p.id, version: p.version }, ctx),
																);
														}}
													>
														Remove
													</button>
												</nav>
											</details>
										))}
									</>
								)}
							</>
						)}{" "}
					</>
				) : (
					<>
						<details open>
							<summary>Session access, private export &amp; WeKnora</summary>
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
								Shared cards are available to authorized agents and may be indexed. This setting does not expose
								private notes or control Executor keys.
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
							<button type="button" disabled={!book.pages.length} onClick={() => exportPages(book.pages)}>
								Export approved Markdown
							</button>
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
			<p>Saving or testing does not connect WeKnora or upload notebook pages.</p>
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
									"Copy the saved Bifrost key into local WeKnora’s encrypted model settings? This tests a synthetic orchard sentence through NeuralWatt, may incur charges and removes the test document. No notebook pages are sent. Disconnecting or replacing your Pi key will NOT revoke the copy in WeKnora.",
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
						Requires the private Lite setup service on this host and a modern sk-bf- key. Copies the key to
						WeKnora. No automatic publishing.
					</small>
				</>
			)}
			{connected && (
				<p>
					{activated ? "Lite retrieval verified. " : ""}WeKnora connected. Manage the connector in Access, export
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
