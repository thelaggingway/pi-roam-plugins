// Unified Bifrost Manager dashboard: Overview, Models, Diagnostics, and Maintenance for both local and remote gateways.

import { type ReactNode, useState } from "react";
import {
	type BifrostSnapshot,
	type BifrostUsageSnapshot,
	match,
	missing,
	type ProviderBalance,
	type ProviderUsageRow,
	type Row,
} from "./data.ts";
import s from "./manager.module.css";

const TABS = ["Overview", "Usage", "Models", "Diagnostics", "Maintenance"] as const;
type Tab = (typeof TABS)[number];

const FILTERS = [
	"All models",
	"Chat",
	"In Pi",
	"Outside Pi",
	"Vision",
	"Reasoning",
	"Tools",
	"1M+ context",
	"Zero rates",
	"Missing price",
	"Degraded",
	"Unknown mode",
	"Drift",
	"Catalog conflict",
	"Sync issues",
	"Needs review",
] as const;

const fmtNum = (n: number | null) => (n == null ? "—" : n.toLocaleString("en-US"));
const fmtRate = (n: number | null) => (n == null ? "—" : `$${n.toLocaleString("en-US", { maximumFractionDigits: 8 })}`);
const fmtYn = (b: boolean | null) => (b === null ? "Unknown" : b ? "Yes" : "No");
const fmtTime = (ms: number | null) => (ms == null ? "Never" : new Date(ms).toLocaleString());
const fmtUsd = (n: number) => (n === 0 ? "$0.00" : n >= 1 ? `$${n.toFixed(2)}` : `$${n.toFixed(4)}`);
const fmtTok = (n: number) =>
	n >= 1e9
		? `${(n / 1e9).toFixed(2)}B`
		: n >= 1e6
			? `${(n / 1e6).toFixed(1)}M`
			: n >= 1e3
				? `${(n / 1e3).toFixed(1)}k`
				: String(n);
const fmtBal = (b: ProviderBalance) =>
	b.unitAmount !== undefined && b.unitLabel
		? `${b.unitAmount.toLocaleString("en-US")} ${b.unitLabel} (~${fmtUsd(b.amount)})`
		: b.currency.toUpperCase() === "USD"
			? fmtUsd(b.amount)
			: `${b.amount.toFixed(2)} ${b.currency.toUpperCase()}`;
const fmtReset = (iso?: string) => {
	if (!iso) return null;
	const diff = Date.parse(iso) - Date.now();
	if (!Number.isFinite(diff)) return null;
	if (diff <= 0) return "resets soon";
	const mins = Math.floor(diff / 60_000);
	if (mins < 60) return `resets in ${mins}m`;
	const hrs = Math.floor(mins / 60);
	if (hrs < 48) return `resets in ${hrs}h ${mins % 60}m`;
	return `resets in ${Math.floor(hrs / 24)}d ${hrs % 24}h`;
};

function UsageSection({
	usage,
	usageBusy,
	refreshUsage,
}: {
	readonly usage: BifrostUsageSnapshot | null;
	readonly usageBusy: boolean;
	readonly refreshUsage: () => void;
}) {
	const [range, setRange] = useState<"24h" | "7d" | "30d">("7d");
	const sources = usage?.sources ?? [];
	const primary = sources.find((src) => src.data !== null) ?? sources[0] ?? null;

	if (!usage || sources.length === 0) {
		return (
			<section>
				<h2>Upstream Usage &amp; Quotas</h2>
				<p>
					No Bifrost usage endpoint responded yet. Ensure <code>models-api-server</code> (
					<code>:9092/v1/usage</code>) is running locally or exposed on your remote gateway origin.
				</p>
				<button type="button" disabled={usageBusy} onClick={refreshUsage}>
					{usageBusy ? "Checking…" : "Check usage now"}
				</button>
			</section>
		);
	}

	return (
		<>
			<div className={s.controls}>
				<div className={s.flex}>
					{(["24h", "7d", "30d"] as const).map((r) => (
						<button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>
							Spend {r}
						</button>
					))}
				</div>
				<button type="button" disabled={usageBusy} onClick={refreshUsage}>
					{usageBusy ? "Refreshing…" : "Refresh usage"}
				</button>
			</div>

			{sources.map((src) => {
				const d = src.data;
				if (!d) {
					return (
						<section key={src.id}>
							<h2>{src.label}</h2>
							<p className={s.warn}>{src.error || "Usage unavailable"}</p>
						</section>
					);
				}
				const providers = [...d.providers].sort((a, b) => {
					const aRank = a.windows.length > 0 ? 0 : a.balance ? 1 : 2;
					const bRank = b.windows.length > 0 ? 0 : b.balance ? 1 : 2;
					return aRank - bRank || a.name.localeCompare(b.name);
				});
				let totalUsd = 0;
				let sawCoral = false;
				let windowCount = 0;
				for (const p of providers) {
					windowCount += p.windows.length;
					if (
						p.balance &&
						(p.balance.currency.toUpperCase() === "USD" || p.balance.currency.toUpperCase() === "USDC")
					) {
						if (p.id === "coral-sub" || p.id === "coralbricks") {
							if (!sawCoral) {
								sawCoral = true;
								totalUsd += p.balance.amount;
							}
						} else {
							totalUsd += p.balance.amount;
						}
					}
				}
				const totals = d.gatewayTotals?.[range];
				return (
					<div key={src.id}>
						<div className={s.cards}>
							<div className={s.stat}>
								<span>Prepaid Balances</span>
								<strong>{fmtUsd(totalUsd)}</strong>
								<small>
									{src.label}
									{d.virtualKey?.name ? ` · VK ${d.virtualKey.name}` : ""}
								</small>
							</div>
							<div className={s.stat}>
								<span>Quota Windows</span>
								<strong>{windowCount}</strong>
								<small>{providers.filter((p) => p.windows.length > 0).length} providers with windows</small>
							</div>
							<div className={s.stat}>
								<span>Gateway Spend ({range})</span>
								<strong>{fmtUsd(totals?.costUsd ?? 0)}</strong>
								<small>
									{(totals?.requests ?? 0).toLocaleString("en-US")} reqs · {fmtTok(totals?.totalTokens ?? 0)}{" "}
									tok
								</small>
							</div>
							<div className={s.stat}>
								<span>Authorized Providers</span>
								<strong>{providers.length}</strong>
								<small>Checked {new Date(d.checkedAt).toLocaleTimeString()}</small>
							</div>
						</div>

						<div className={s.usageGrid}>
							{providers.map((p: ProviderUsageRow) => {
								const g = p.gatewaySpend?.[range];
								return (
									<section key={p.id} className={p.warning || p.error ? s.alert : undefined}>
										<div className={s.flex} style={{ justifyContent: "space-between" }}>
											<h3>
												{p.name}
												{p.plan ? <small> · {p.plan}</small> : null}
											</h3>
											<span className={p.status === "ok" || p.status === "active" ? s.good : s.warn}>
												{p.status}
											</span>
										</div>

										{p.balance && <Line label="Balance" value={fmtBal(p.balance)} />}

										{!p.balance && p.windows.length === 0 && typeof p.meta?.monthTokens === "number" && (
											<Line
												label="30d account tokens"
												value={`${fmtTok(p.meta.monthTokens)}${typeof p.meta.monthCacheHitPct === "number" ? ` (${p.meta.monthCacheHitPct}% cached)` : ""}`}
											/>
										)}

										{!p.balance && p.windows.length === 0 && typeof p.meta?.note === "string" && (
											<p>{p.meta.note}</p>
										)}

										{p.windows.map((w) => {
											const left = Math.max(0, Math.min(100, 100 - w.usedPercent));
											const reset = fmtReset(w.resetsAt);
											return (
												<div key={w.id} className={s.usageWin}>
													<div className={s.flex} style={{ justifyContent: "space-between" }}>
														<span>{w.label}</span>
														<b>
															{Math.round(left)}% left (
															{w.usedPercent.toFixed(w.usedPercent < 10 ? 1 : 0)}% used)
														</b>
													</div>
													<div className={s.track}>
														<span style={{ width: `${Math.max(0, Math.min(100, w.usedPercent))}%` }} />
													</div>
													{(w.detail || reset) && (
														<small>{[w.detail, reset].filter(Boolean).join(" · ")}</small>
													)}
												</div>
											);
										})}

										{(p.warning || p.error || p.lastError) && (
											<p className={s.warn}>{p.warning || p.error || p.lastError}</p>
										)}

										<Line
											label={`Gateway (${range})`}
											value={
												g && g.requests > 0
													? `${g.requests.toLocaleString("en-US")} req · ${fmtTok(g.totalTokens)} tok · ${fmtUsd(g.costUsd)}`
													: "No traffic"
											}
										/>
									</section>
								);
							})}
						</div>
					</div>
				);
			})}
			{primary && null}
		</>
	);
}

function Stat({ title, value, note, open }: { title: string; value: ReactNode; note: string; open: () => void }) {
	return (
		<button type="button" className={s.stat} onClick={open}>
			<span>{title} ↗</span>
			<strong>{value}</strong>
			<small>{note}</small>
		</button>
	);
}

function Line({ label, value }: { label: string; value: ReactNode }) {
	return (
		<div className={s.line}>
			<span>{label}</span>
			<b>{value}</b>
		</div>
	);
}

function Detail({ row: r, hasLocal }: { row: Row; hasLocal: boolean }) {
	const p = r.pi;
	const fields = [
		["Context", fmtNum(r.context), fmtNum(p?.context ?? null)],
		["Max output", fmtNum(r.output), fmtNum(p?.output ?? null)],
		["Reasoning", fmtYn(r.reasoning), fmtYn(p?.reasoning ?? null)],
		["Vision", fmtYn(r.vision), fmtYn(p?.vision ?? null)],
		["Efforts", r.efforts.join(", ") || "—", p?.efforts.join(", ") || "—"],
		["Input / 1M", fmtRate(r.cost.input), fmtRate(p?.cost.input ?? null)],
		["Output / 1M", fmtRate(r.cost.output), fmtRate(p?.cost.output ?? null)],
		["Cache read / 1M", fmtRate(r.cost.read), fmtRate(p?.cost.read ?? null)],
		["Cache write / 1M", fmtRate(r.cost.write), fmtRate(p?.cost.write ?? null)],
	];
	return (
		<div className={s.detail}>
			<div>
				<h3>{r.id}</h3>
				<Line
					label="Source"
					value={r.source === "both" ? "Local + Gateway" : r.source === "local" ? "Local host" : "Gateway URL"}
				/>
				{r.gatewayUrl && <Line label="Endpoint" value={r.gatewayUrl} />}
				<Line label="Mode" value={r.mode} />
				<Line label="Function calling" value={fmtYn(r.tools)} />
				<Line label="Accepts" value={r.inputs.join(", ") || "—"} />
				<Line label="Returns" value={r.outputs.join(", ") || "—"} />
				<Line label="Visible to key" value={fmtYn(r.visible)} />
				{hasLocal && <Line label="Pi CLI entry" value={fmtYn(r.cli)} />}
				<Line label="Degraded" value={fmtYn(r.degraded)} />
				{r.issues.length > 0 && <p className={s.warn}>{r.issues.join(" · ")}</p>}
			</div>
			<div>
				<div className={s.comparison}>
					<b>Field</b>
					<b>Catalog</b>
					<b>Pi Roam</b>
				</div>
				{fields.map(([k, v, w]) => (
					<div key={k} className={s.comparison}>
						<span>{k}</span>
						<span>{v}</span>
						<span>{p ? w : "—"}</span>
					</div>
				))}
				{missing(r) && <p>Pi can retain a previous price or use zero when the catalog has no rate.</p>}
			</div>
		</div>
	);
}

function ModelRow({ row: r, hasLocal }: { row: Row; hasLocal: boolean }) {
	const [expanded, setExpanded] = useState(false);
	return (
		<>
			<tr className={expanded ? s.activeRow : undefined}>
				<td>
					<button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
						{expanded ? "−" : "+"} {r.name}
						<small>
							{r.provider} · {r.mode}
							{r.source === "both" ? " · Local + GW" : ""}
						</small>
					</button>
				</td>
				<td>{fmtNum(r.context)}</td>
				<td>{fmtNum(r.output)}</td>
				<td>{fmtRate(r.cost.input)}</td>
				<td>{fmtRate(r.cost.output)}</td>
				<td>
					{[r.reasoning ? "Reason" : "", r.vision ? "Vision" : "", r.tools ? "Tools" : ""]
						.filter(Boolean)
						.join(" · ") || "—"}
				</td>
				<td>
					{r.pi ? "In Pi" : r.mode === "decision" ? "Decision only" : "Excluded"}
					{r.issues.length > 0 && <small className={s.warn}>{r.issues[0]}</small>}
				</td>
			</tr>
			{expanded && (
				<tr>
					<td colSpan={7}>
						<Detail row={r} hasLocal={hasLocal} />
					</td>
				</tr>
			)}
		</>
	);
}

export function Inspector({
	data: d,
	usage,
	usageBusy,
	refreshUsage,
	refresh,
	syncFromGateway,
	refreshGateways,
	reconcile,
	busy,
	error,
}: {
	readonly data: BifrostSnapshot;
	readonly usage: BifrostUsageSnapshot | null;
	readonly usageBusy: boolean;
	readonly refreshUsage: () => void;
	readonly refresh: () => void;
	readonly syncFromGateway: () => void;
	readonly refreshGateways: () => void;
	readonly reconcile: () => void;
	readonly busy: boolean;
	readonly error: boolean;
}) {
	const [tab, setTab] = useState<Tab>("Overview");
	const [q, setQ] = useState("");
	const [provider, setProvider] = useState("");
	const [filter, setFilter] = useState<string>("All models");
	const [sort, setSort] = useState("Name");
	const [limit, setLimit] = useState(50);

	const rows = d.rows;
	const providers = [...new Set(rows.map((r) => r.provider))].sort();
	const chat = rows.filter((r) => r.mode === "chat");
	const loaded = rows.filter((r) => r.pi !== null);
	const needsReview = rows.filter((r) => r.issues.length > 0);
	const hasLocal = d.local !== null;
	const hasGateways = d.gateways.length > 0;

	const go = (nextFilter = "All models", nextProvider = "") => {
		setFilter(nextFilter);
		setProvider(nextProvider);
		setQ("");
		setLimit(50);
		setTab("Models");
	};

	const needle = q.trim().toLowerCase();
	const found = rows
		.filter(
			(r) =>
				(!provider || r.provider === provider) &&
				match(r, filter) &&
				(!needle ||
					r.id.toLowerCase().includes(needle) ||
					r.name.toLowerCase().includes(needle) ||
					r.provider.toLowerCase().includes(needle)),
		)
		.sort((a, b) => {
			if (sort === "Largest context") return (b.context ?? -1) - (a.context ?? -1) || a.id.localeCompare(b.id);
			if (sort === "Largest output") return (b.output ?? -1) - (a.output ?? -1) || a.id.localeCompare(b.id);
			if (sort === "Lowest input")
				return (a.cost.input ?? 1e12) - (b.cost.input ?? 1e12) || a.id.localeCompare(b.id);
			if (sort === "Lowest output")
				return (a.cost.output ?? 1e12) - (b.cost.output ?? 1e12) || a.id.localeCompare(b.id);
			return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
		});

	const providerCounts = providers
		.map((p) => ({
			name: p,
			total: rows.filter((r) => r.provider === p).length,
			inPi: rows.filter((r) => r.provider === p && r.pi !== null).length,
		}))
		.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
	const maxProviderCount = Math.max(1, ...providerCounts.map((p) => p.total));

	const modeLabel =
		d.mode === "hybrid"
			? "Local + Remote Gateway"
			: d.mode === "local"
				? "Local Bifrost"
				: d.mode === "remote"
					? "Remote Gateway"
					: "Unconfigured";

	return (
		<div className={s.wrap} data-bifrost-manager="">
			<div className={s.inner}>
				<header>
					<div>
						<div className={s.kicker}>BIFROST MANAGER · {modeLabel.toUpperCase()}</div>
						<h1>Bifrost Catalog &amp; Diagnostics</h1>
						<div className={s.flex}>
							{hasLocal && (
								<>
									<span className={d.local?.api ? s.good : s.warn}>
										API 8083 · {d.local?.api ? "OK" : "Down"}
									</span>
									<span className={d.local?.gateway ? s.good : s.warn}>
										Catalog 9092 · {d.local?.gateway ? "OK" : "Down"}
									</span>
								</>
							)}
							{hasGateways && (
								<span
									className={
										d.gateways.every((g) => g.status === "signedIn" && !g.lastError) ? s.good : s.warn
									}
								>
									{d.gateways.length} gateway{d.gateways.length === 1 ? "" : "s"} ·{" "}
									{d.gateways.reduce((acc, g) => acc + g.modelCount, 0)} models
								</span>
							)}
							<span>Updated {new Date(d.time).toLocaleTimeString()}</span>
						</div>
					</div>
					<div className={s.flex}>
						{(hasGateways || hasLocal) && (
							<button
								type="button"
								data-bifrost-sync-upstream=""
								disabled={busy}
								onClick={syncFromGateway}
								title="Pull latest models & metadata from upstream Bifrost gateway (zero LLMs)"
							>
								{busy ? "Syncing…" : "Sync from gateway"}
							</button>
						)}
						<button type="button" disabled={busy} onClick={refresh}>
							{busy ? "Refreshing…" : "Refresh view"}
						</button>
					</div>
				</header>

				{error && <p className={s.warn}>Could not refresh the latest snapshot. Showing last known data.</p>}

				{d.local?.quality?.blocked && (
					<section className={s.alert}>
						<h2 className={s.warn}>
							Local sync paused · {d.local.quality.count}/{d.local.quality.total} model issues
						</h2>
						<p>More than 10% of discovered routes had sync issues. Review the affected IDs below.</p>
						<button type="button" onClick={() => go("Sync issues")}>
							Review affected models
						</button>
					</section>
				)}

				{d.warnings.length > 0 && (
					<section>
						{d.warnings.map((w) => (
							<p key={w} className={s.warn}>
								{w}
							</p>
						))}
					</section>
				)}

				<nav aria-label="Bifrost Manager tabs">
					{TABS.map((t) => (
						<button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>
							{t}
						</button>
					))}
				</nav>

				{tab === "Usage" && <UsageSection usage={usage} usageBusy={usageBusy} refreshUsage={refreshUsage} />}

				{tab === "Overview" && (
					<>
						{d.mode === "unconfigured" && (
							<section>
								<h2>Connect a Bifrost gateway</h2>
								<p>
									No local Bifrost server or gateway connection was detected yet. Open{" "}
									<strong>Settings → Models → Add provider → Bifrost Gateway</strong> and enter any local (e.g.{" "}
									<code>http://127.0.0.1:8083/v1</code>) or public (<code>https://…/v1</code>) URL with your
									API / Virtual Key to load models dynamically.
								</p>
							</section>
						)}
						<div className={s.cards}>
							<Stat
								title="In Pi Roam"
								value={loaded.length}
								note={`${chat.length} chat of ${rows.length} total`}
								open={() => go("In Pi")}
							/>
							<Stat
								title="Reasoning"
								value={rows.filter((r) => r.reasoning).length}
								note={`${rows.filter((r) => r.vision).length} vision · ${rows.filter((r) => (r.context ?? 0) >= 1_000_000).length} 1M+ ctx`}
								open={() => go("Reasoning")}
							/>
							<Stat
								title="Providers"
								value={providers.length}
								note={
									hasGateways
										? `${d.gateways.length} gateway connection${d.gateways.length === 1 ? "" : "s"}`
										: "Local Bifrost"
								}
								open={() => go("All models")}
							/>
							<Stat
								title="Needs review"
								value={needsReview.length}
								note={
									hasLocal
										? `${rows.filter((r) => match(r, "Drift")).length} drift · ${rows.filter((r) => match(r, "Sync issues")).length} sync`
										: `${rows.filter((r) => match(r, "Missing price")).length} missing price · ${rows.filter((r) => match(r, "Zero rates")).length} $0`
								}
								open={() => go(needsReview.length > 0 ? "Needs review" : "All models")}
							/>
						</div>

						{hasGateways && (
							<section>
								<h2>Connected gateways</h2>
								{d.gateways.map((gw) => (
									<Line
										key={gw.thing}
										label={`${gw.baseUrl} (${gw.isLocal ? "local" : "public"})`}
										value={
											gw.status === "signedIn" && !gw.lastError
												? `${gw.modelCount} chat · ${gw.skippedCount} skipped`
												: gw.lastError || "Sign-in required"
										}
									/>
								))}
							</section>
						)}

						{providerCounts.length > 0 && (
							<section>
								<h2>Upstream providers</h2>
								{providerCounts.map((p) => (
									<button
										key={p.name}
										type="button"
										className={s.provider}
										onClick={() => go("All models", p.name)}
									>
										<b>{p.name}</b>
										<span className={s.track}>
											<span style={{ width: `${Math.round((p.total / maxProviderCount) * 100)}%` }} />
										</span>
										<span>
											{p.inPi}/{p.total} in Pi
										</span>
									</button>
								))}
							</section>
						)}
					</>
				)}

				{tab === "Models" && (
					<>
						<div className={s.controls}>
							<input
								aria-label="Search models"
								placeholder="Search model ID, name, or provider…"
								value={q}
								onChange={(e) => {
									setQ(e.target.value);
									setLimit(50);
								}}
							/>
							<select
								aria-label="Provider"
								value={provider}
								onChange={(e) => {
									setProvider(e.target.value);
									setLimit(50);
								}}
							>
								<option value="">All providers ({providers.length})</option>
								{providers.map((p) => (
									<option key={p} value={p}>
										{p}
									</option>
								))}
							</select>
							<select
								aria-label="Filter"
								value={filter}
								onChange={(e) => {
									setFilter(e.target.value);
									setLimit(50);
								}}
							>
								{FILTERS.map((f) => (
									<option key={f}>{f}</option>
								))}
							</select>
							<select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}>
								{["Name", "Largest context", "Largest output", "Lowest input", "Lowest output"].map((f) => (
									<option key={f}>{f}</option>
								))}
							</select>
							<button
								type="button"
								onClick={() => {
									go();
									setSort("Name");
								}}
							>
								Reset
							</button>
						</div>
						<p>
							{found.length} matches · Select a model to inspect details. Prices in USD per million tokens. —
							means not reported; $0 does not exclude subscription costs.
						</p>
						<div className={s.scroll}>
							<table>
								<thead>
									<tr>
										{["Model", "Context", "Max output", "Input", "Output", "Capabilities", "Status"].map(
											(h) => (
												<th key={h}>{h}</th>
											),
										)}
									</tr>
								</thead>
								<tbody>
									{found.slice(0, limit).map((r) => (
										<ModelRow key={r.id} row={r} hasLocal={hasLocal} />
									))}
								</tbody>
							</table>
							{!found.length && <p className={s.empty}>No models match. Try resetting the filters.</p>}
						</div>
						{found.length > limit && (
							<button type="button" onClick={() => setLimit(limit + 50)}>
								Show next {Math.min(50, found.length - limit)}
							</button>
						)}
					</>
				)}

				{tab === "Diagnostics" && (
					<>
						<h2>Metadata &amp; catalog checks</h2>
						<p>Counts may overlap. Select a check to inspect matching models.</p>
						<div className={s.cards}>
							{(hasLocal
								? ["Sync issues", "Missing price", "Degraded", "Unknown mode", "Drift"]
								: ["Missing price", "Zero rates", "Reasoning", "Vision", "1M+ context"]
							).map((f) => (
								<Stat
									key={f}
									title={f}
									value={rows.filter((r) => match(r, f)).length}
									note={`${chat.filter((r) => match(r, f)).length} chat routes`}
									open={() => go(f)}
								/>
							))}
						</div>
						<section>
							<h2>Discovery and delivery</h2>
							{hasGateways && (
								<>
									<Line
										label="Configured gateway connections"
										value={`${d.gateways.length} (${d.gateways.filter((g) => g.isLocal).length} local, ${d.gateways.filter((g) => !g.isLocal).length} public)`}
									/>
									<Line
										label="Gateway chat models loaded"
										value={d.gateways.reduce((acc, g) => acc + g.modelCount, 0)}
									/>
									<Line
										label="Gateway non-chat entries skipped"
										value={d.gateways.reduce((acc, g) => acc + g.skippedCount, 0)}
									/>
								</>
							)}
							{hasLocal && (
								<>
									<Line
										label="Local Bifrost (8083) · Pi virtual key"
										value={fmtNum(d.local?.directCount ?? null)}
									/>
									<Line
										label="Enriched gateway (9092) · same key"
										value={fmtNum(d.local?.gatewayCount ?? null)}
									/>
									<Line label="Local catalog · parameter feed" value={fmtNum(d.local?.models ?? null)} />
									<Line label="Pi CLI · configured" value={rows.filter((r) => r.cli).length} />
								</>
							)}
							<Line label="Pi Roam · available models" value={loaded.length} />
						</section>
					</>
				)}

				{tab === "Maintenance" && (
					<>
						<section>
							<h2>Gateway connections (local or public URL)</h2>
							{d.gateways.length === 0 ? (
								<p>
									No dynamic Bifrost Gateway provider configured yet. Add one under{" "}
									<strong>Settings → Models → Add provider → Bifrost Gateway</strong> with any local or public
									URL and API key.
								</p>
							) : (
								<>
									{d.gateways.map((gw) => (
										<div key={gw.thing} className={s.gwBlock}>
											<Line label="Base URL" value={gw.baseUrl} />
											<Line label="Network" value={gw.isLocal ? "Local loopback" : "Public / remote"} />
											<Line
												label="Status"
												value={gw.status === "signedIn" ? "Connected" : "Sign-in required"}
											/>
											<Line label="Models" value={`${gw.modelCount} chat · ${gw.skippedCount} skipped`} />
											<Line label="Last catalog refresh" value={fmtTime(gw.refreshedAt)} />
											<Line label="Last check" value={fmtTime(gw.lastCheckedAt)} />
											{gw.lastError && <p className={s.warn}>Last error: {gw.lastError}</p>}
										</div>
									))}
									<p>
										Connected gateways refresh automatically every 6 hours in the background, or immediately
										when you click Refresh gateways.
									</p>
									<button type="button" disabled={busy} onClick={refreshGateways}>
										Refresh all gateways now
									</button>
								</>
							)}
						</section>

						{hasLocal && d.local && (
							<>
								<section>
									<h2>Local host services</h2>
									<Line label="Bifrost · 8083" value={d.local.version} />
									<Line label="Catalog · 9092 release" value={d.local.release} />
									<Line
										label="Pi sync timer · every 2 min"
										value={d.local.timer === null ? "Unknown" : d.local.timer ? "Active" : "Inactive"}
									/>
									<Line label="Last Pi sync" value={d.local.lastSync} />
									<Line label="Exact models.dev name matches" value={fmtNum(d.local.publicNames)} />
									<Line label="Sync result" value={d.local.sync} />
									<Line
										label="Last verified pair"
										value={
											d.local.verifiedAt
												? new Date(d.local.verifiedAt * 1000).toLocaleString()
												: "Not verified"
										}
									/>
									<Line label="Private rollback copy" value={d.local.backup ? "Available" : "Not verified"} />
									<button type="button" disabled={busy} onClick={reconcile}>
										Reconcile Pi and CLI now
									</button>
									<p>
										Runs the host&apos;s guarded bifrost-sync.service job. Does not upgrade software or
										restart Pi.
									</p>
								</section>
								<section>
									<h2>Recent Pi syncs</h2>
									{d.local.history.length ? (
										d.local.history.map((line) => <p key={line}>{line}</p>)
									) : (
										<p>No recent successful sync summaries available.</p>
									)}
								</section>
							</>
						)}
					</>
				)}
			</div>
		</div>
	);
}
