import { ErrorLine, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import styles from "./shared.module.css";
import { SharedManager } from "./shared.ts";

const params = {};
const statusFields = ["status"] as const;

type SharedHit = {
	id: string;
	version: number;
	title: string;
	body: string;
	source: string;
	project: string;
	domain: string;
	by: string;
	at: number;
	indexed: boolean;
};

type Found = {
	readonly query: string;
	readonly total: number;
	readonly items: readonly SharedHit[];
};

export function SharedPanel() {
	const h = useHeld(SharedManager, params, statusFields);
	const held = h.kind === "ready" ? h.held : undefined;
	const action = useAction(held);

	const [keyName, setKeyName] = useState("");
	const [keyDays, setKeyDays] = useState("30");
	const [keyWrite, setKeyWrite] = useState(false);
	const [token, setToken] = useState<string>();
	const [copied, setCopied] = useState(false);

	const [pendingDelete, setPendingDelete] = useState<{ readonly id: string; readonly version: number }>();
	const [confirmTitle, setConfirmTitle] = useState("");
	const [confirmVersion, setConfirmVersion] = useState("");

	const [searchQuery, setSearchQuery] = useState("");
	const [found, setFound] = useState<Found>();

	if (!held) {
		const message =
			h.kind === "failed"
				? "Shared knowledge settings unavailable."
				: h.kind === "unavailable"
					? "Shared knowledge is available only to the signed-in Pi owner."
					: "Loading shared knowledge settings…";
		return (
			<details data-shared="">
				<summary>Shared Knowledge &amp; API</summary>
				<p>{message}</p>
			</details>
		);
	}

	const status = held.data.status;
	const api = held.plain;
	const basePath = "/x/knowledge/v1";
	const apiBase = typeof location !== "undefined" ? `${location.origin}${basePath}` : basePath;
	const busy = action.pending;

	const trimmedName = keyName.trim();
	const days = Number(keyDays);
	const mintValid =
		trimmedName.length >= 1 && trimmedName.length <= 64 && Number.isInteger(days) && days >= 1 && days <= 365;

	const mint = () => {
		if (!mintValid || token) return;
		void action
			.run((ctx) => api.mint({ name: trimmedName, write: keyWrite, days }, ctx))
			.then((r) => {
				if (r.kind !== "done") return;
				setToken(r.value.token);
				setCopied(false);
				setKeyName("");
				setKeyDays("30");
				setKeyWrite(false);
			});
	};

	const browse = (offset: number, query: string) => {
		void action
			.run((ctx) => api.browse({ query, offset }, ctx))
			.then((r) => {
				if (r.kind !== "done") return;
				const value = r.value;
				setFound((cur) =>
					offset === 0 || !cur
						? { query, total: value.total, items: value.items }
						: { query: cur.query, total: value.total, items: [...cur.items, ...value.items] },
				);
			});
	};

	const resetConfirm = () => {
		setPendingDelete(undefined);
		setConfirmTitle("");
		setConfirmVersion("");
	};

	const archive = (id: string, version: number) => {
		void action
			.run((ctx) => api.decide({ id, version, approve: true }, ctx))
			.then((r) => {
				if (r.kind === "done") {
					resetConfirm();
					setFound(undefined);
				}
			});
	};

	return (
		<details
			data-shared=""
			onToggle={(event) => {
				if (!event.currentTarget.open) setToken(undefined);
			}}
		>
			<summary>Shared Knowledge &amp; API</summary>
			<div className={styles.panel}>
				<p className={styles.separation}>
					Shared Knowledge is separate from your private notebook pages and from your Pi owner API keys. Keys
					created here work only with the shared knowledge API at <code data-shared-api-base="">{apiBase}</code>.
					They cannot read private pages or manage Pi. Never paste a Pi key here.
				</p>
				<small>
					{status.count} shared entries · {status.keys.length} keys · {status.requests.length} pending requests
				</small>
				<ErrorLine text={action.error} />

				{token ? (
					<div className={styles.token} data-shared-token-reveal="">
						<strong>Copy this key now. It is shown once and will not be revealed again.</strong>
						<code className={styles.tokenCode}>{token}</code>
						<nav className={styles.actions}>
							<button
								type="button"
								onClick={() => {
									void navigator.clipboard
										?.writeText(token)
										.then(() => setCopied(true))
										.catch(() => setCopied(false));
								}}
							>
								{copied ? "Copied" : "Copy key"}
							</button>
							<button
								type="button"
								onClick={() => {
									setToken(undefined);
									setCopied(false);
								}}
							>
								I have saved it — hide
							</button>
						</nav>
					</div>
				) : null}

				<section className={styles.section} data-shared-keys="">
					<h3>Keys</h3>
					{status.keys.length === 0 ? <p>No shared API keys yet.</p> : null}
					{status.keys.map((k) => {
						const expired = k.expires <= Date.now();
						return (
							<article key={k.id} className={styles.card}>
								<div>
									<b>{k.name}</b>
									<span className={styles.badge}>{k.write ? "Read & write" : "Read-only"}</span>
									{expired ? <span className={styles.badge}>Expired</span> : null}
								</div>
								<small>
									Created {new Date(k.created).toLocaleString()} · Expires{" "}
									{new Date(k.expires).toLocaleString()}
								</small>
								<small>Key ID: {k.id}</small>
								<div className={styles.actions}>
									<button
										type="button"
										disabled={busy}
										onClick={() => {
											if (confirm(`Revoke the shared key “${k.name}”? Clients using it will lose access.`)) {
												setToken(undefined);
												void action.run((ctx) => api.revoke({ id: k.id }, ctx));
											}
										}}
									>
										Revoke key
									</button>
								</div>
							</article>
						);
					})}
				</section>

				<form
					onSubmit={(e) => {
						e.preventDefault();
						mint();
					}}
				>
					<h3>Create key</h3>
					<p>Read-only is the default. Keys are shown only once, at creation.</p>
					<label>
						Name · 1 to 64 characters
						<input
							name="sharedKeyName"
							required
							minLength={1}
							maxLength={64}
							autoComplete="off"
							value={keyName}
							disabled={busy}
							onChange={(e) => setKeyName(e.currentTarget.value)}
						/>
					</label>
					<label>
						Expires in days · 1 to 365
						<input
							name="sharedKeyDays"
							type="number"
							required
							min={1}
							max={365}
							step={1}
							value={keyDays}
							disabled={busy}
							onChange={(e) => setKeyDays(e.currentTarget.value)}
						/>
					</label>
					<label>
						<input
							type="checkbox"
							checked={keyWrite}
							disabled={busy}
							onChange={(e) => setKeyWrite(e.currentTarget.checked)}
						/>{" "}
						Allow write access · explicit opt-in
					</label>
					{keyWrite ? (
						<p className={styles.warn}>
							Write keys can change shared content. Content sent with a write key may be sent to WeKnora and its
							embedding vendor for indexing. This does not grant access to your private pages or Pi keys.
						</p>
					) : (
						<p className={styles.muted}>Write access is off: this key can only read shared content.</p>
					)}
					<button type="submit" disabled={busy || !mintValid || !!token}>
						Create {keyWrite ? "read & write" : "read-only"} key
					</button>
				</form>

				<section className={styles.section} data-shared-requests="">
					<h3>Pending requests</h3>
					{status.requests.length === 0 ? <p>No pending shared requests.</p> : null}
					{status.requests.map((r) => {
						const confirming = pendingDelete?.id === r.id && pendingDelete.version === r.version;
						const matches =
							confirmTitle === r.title && confirmVersion.trim() !== "" && Number(confirmVersion) === r.version;
						return (
							<article key={`${r.id}-${r.version}`} className={styles.card}>
								<small>Shared document · v{r.version}</small>
								<h3>{r.title}</h3>

								<p>Reason: {r.reason}</p>

								<small>
									Requested by {r.by} · {new Date(r.at).toLocaleString()} · document {r.id}
								</small>
								<div className={styles.actions}>
									<button
										type="button"
										disabled={busy}
										onClick={() =>
											void action.run((ctx) =>
												api.decide({ id: r.id, version: r.version, approve: false }, ctx),
											)
										}
									>
										Decline request
									</button>
									<button
										type="button"
										disabled={busy}
										onClick={() => {
											setPendingDelete({ id: r.id, version: r.version });
											setConfirmTitle("");
											setConfirmVersion("");
										}}
									>
										Review archive
									</button>
								</div>
								{confirming ? (
									<div className={styles.confirm}>
										<p>
											Type the exact title and version to confirm deleting the shared-store copy of “
											{r.title}” v{r.version}. This soft-archives it in the shared store only; remote copies,
											including WeKnora, are retained.
										</p>
										<label>
											Exact title
											<input
												autoComplete="off"
												value={confirmTitle}
												disabled={busy}
												onChange={(e) => setConfirmTitle(e.currentTarget.value)}
											/>
										</label>
										<label>
											Exact version
											<input
												type="number"
												min={1}
												step={1}
												value={confirmVersion}
												disabled={busy}
												onChange={(e) => setConfirmVersion(e.currentTarget.value)}
											/>
										</label>
										<div className={styles.actions}>
											<button
												type="button"
												disabled={busy || !matches}
												onClick={() => archive(r.id, r.version)}
											>
												Confirm archive
											</button>
											<button type="button" disabled={busy} onClick={resetConfirm}>
												Cancel
											</button>
										</div>
									</div>
								) : null}
							</article>
						);
					})}
				</section>

				<section className={styles.section} data-shared-browse="">
					<h3>Browse shared knowledge</h3>
					<p className={styles.muted}>
						Results load only when you press the button, 20 at a time. Titles, bodies and sources are shown as
						plain text.
					</p>
					<div className={styles.searchRow}>
						<input
							type="search"
							aria-label="Search shared knowledge"
							placeholder="Search shared entries"
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.currentTarget.value)}
						/>
						<button
							type="button"
							disabled={busy}
							onClick={() => {
								const query = searchQuery.trim();
								browse(0, query);
							}}
						>
							Search shared
						</button>
					</div>
					{found ? (
						<>
							<small>
								Showing {found.items.length} of {found.total} entries
							</small>
							{found.items.length === 0 ? <p>No matching shared entries.</p> : null}
							{found.items.map((item) => (
								<article key={`${item.id}-${item.version}`} className={styles.card}>
									<small>
										{item.domain} / {item.project} · v{item.version}
									</small>
									<h3>{item.title}</h3>
									<pre>{item.body}</pre>
									<p>Source: {item.source}</p>
									<small>
										{item.by} · {new Date(item.at).toLocaleString()} ·{" "}
										{item.indexed ? "Indexed" : "Not indexed"} · document {item.id}
									</small>
								</article>
							))}
							{found.items.length < found.total ? (
								<button type="button" disabled={busy} onClick={() => browse(found.items.length, found.query)}>
									Load more
								</button>
							) : null}
						</>
					) : null}
				</section>

				<section className={styles.section} data-shared-audit="">
					<h3>Recent shared API activity</h3>
					{status.audit.length === 0 ? <p>No shared API activity yet.</p> : null}
					{status.audit.map((a) => (
						<small key={`${a.at}-${a.by}-${a.action}-${a.id}`} className={styles.audit}>
							{new Date(a.at).toLocaleString()} · {a.by} · {a.action} · {a.id}
						</small>
					))}
				</section>
			</div>
		</details>
	);
}
