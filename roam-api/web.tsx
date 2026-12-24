// Web facet for `roam-api`: owner-only Settings -> API (v1) panel for minting/revoking scoped API keys,
// inspecting the live endpoint catalog, copying CLI/MCP snippets, and viewing redacted audit logs.

import { Button, Input } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, LockIcon, thingPage, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useMemo, useState } from "react";
import { AscendViews } from "../ascend/contract.web.ts";
import { ContextProviders, type SourceProps } from "../context-hub/contract.web.ts";
import { ApiKeyManager, ApiSettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { ALL_API_SCOPES, type ApiScope, ENDPOINT_CATALOG, SCOPE_PRESETS } from "./scopes.ts";

const READ_KEYS = ["keys", "audit", "canManage", "basePath"] as const;
const NO_PARAMS = {} as const;

function RoamApiGlobalSettings() {
	return <RoamApiSettings />;
}

function RoamApiAscendView() {
	return (
		<div style={{ padding: "20px 24px", overflowY: "auto", height: "100%" }}>
			<RoamApiSettings />
		</div>
	);
}

// Static documentation only. Never mount the owner key manager or fetch data for a completion.
const references = [
	["", "Roam API", "capabilities"],
	["threads", "Roam threads", "threads list"],
	["acp", "Roam ACP sessions", "acp list"],
	["automations", "Roam automations", "automations list"],
	["fleet", "Roam fleet", "fleet list"],
	["stats", "Roam usage stats", "stats summary"],
].map(([topic, label, command]) => ({
	id: topic || "api",
	label,
	alias: topic ? `roam-${topic}` : "roam",
	text: topic ? `@roam:${topic}` : "@roam",
	hint: `CLI: roam ${command}`,
}));

function RoamReferences({ report }: SourceProps) {
	useEffect(() => {
		report({ items: references });
	}, [report]);
	return null;
}

export default defineFacet((_host, self) => {
	self.contribute(ContextProviders, [
		{
			id: "roam-api.capabilities",
			title: "Roam API",
			description: "Orchestration references and example CLI commands. Availability depends on permissions.",
			category: "workflows",
			surfaces: ["home", "session", "acp"],
			inline: true,
			source: RoamReferences,
		},
	]);
	thingPage(self, ApiSettingsKind, {
		title: messages.message("preferencesTitle"),
		icon: LockIcon,
		views: [],
		configuration: true,
		settings: { component: RoamApiGlobalSettings },
	});
	preferenceSection(self, {
		name: "roam-api",
		title: messages.message("preferencesTitle"),
		icon: LockIcon,
		component: RoamApiSettings,
	});
	self.contribute(AscendViews, [
		{
			id: "roam-api",
			label: "API (v1)",
			description: "Mint & revoke API keys, inspect endpoints & audit log",
			icon: LockIcon,
			hue: "light-dark(#0f766e, #2dd4bf)",
			order: 42,
			component: RoamApiAscendView,
		},
	]);
	self.contribute(Translations, messages.translations);
});

function RoamApiSettings() {
	const hold = useHeld(ApiKeyManager, NO_PARAMS, READ_KEYS);
	const keys = hold.kind === "ready" ? hold.held.data.keys : [];
	const audit = hold.kind === "ready" ? hold.held.data.audit : [];
	const canManage = hold.kind === "ready" && hold.held.data.canManage;
	const basePath = hold.kind === "ready" ? hold.held.data.basePath : "/x/roam-api/v1";
	const plain = hold.kind === "ready" ? hold.held.plain : undefined;
	const action = useAction();

	const [name, setName] = useState("");
	const [expiresDays, setExpiresDays] = useState("");
	const [selectedScopes, setSelectedScopes] = useState<readonly ApiScope[]>(() => [...SCOPE_PRESETS["read-only"]!]);
	const [revealedToken, setRevealedToken] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);
	const [showEndpoints, setShowEndpoints] = useState(true);
	const [showAudit, setShowAudit] = useState(false);

	const fullBaseUrl = typeof window !== "undefined" ? `${window.location.origin}${basePath}` : basePath;

	const groupedEndpoints = useMemo(() => {
		const map = new Map<string, (typeof ENDPOINT_CATALOG)[number][]>();
		for (const ep of ENDPOINT_CATALOG) {
			const list = map.get(ep.category) ?? [];
			list.push(ep);
			map.set(ep.category, list);
		}
		return [...map.entries()];
	}, []);

	const toggleScope = (scope: ApiScope) => {
		setSelectedScopes((cur) => (cur.includes(scope) ? cur.filter((s) => s !== scope) : [...cur, scope]));
	};

	const createKey = async () => {
		if (!plain || !canManage || !name.trim() || selectedScopes.length === 0) return;
		const days = Number(expiresDays.trim());
		const res = await action.run((ctx) =>
			plain.create(
				{
					name: name.trim(),
					scopes: [...selectedScopes],
					...(Number.isFinite(days) && days >= 1 ? { expiresInDays: Math.round(days) } : {}),
				},
				ctx,
			),
		);
		if (res.kind === "done") {
			setRevealedToken(res.value.plaintextToken);
			setCopied(false);
			setName("");
			setExpiresDays("");
		}
	};

	const revokeKey = async (id: string) => {
		if (!plain || !canManage) return;
		await action.run((ctx) => plain.revoke({ id }, ctx));
	};

	const removeKey = async (id: string) => {
		if (!plain || !canManage) return;
		await action.run((ctx) => plain.remove({ id }, ctx));
	};

	if (hold.kind === "loading") return <p>Loading API settings…</p>;
	if (!canManage) {
		return <p>Only a signed-in Pi owner can mint or manage v1 API keys.</p>;
	}

	return (
		<div style={{ display: "grid", gap: "18px", maxWidth: "820px" }} data-roam-api-settings="">
			<div style={{ display: "grid", gap: "4px" }}>
				<p style={{ margin: 0, color: "var(--muted, #64748b)", fontSize: "0.9rem" }}>
					Authenticated REST JSON orchestration API for external scripts, the <code>piroam-api</code> CLI, and the{" "}
					<code>piroam-mcp</code> stdio MCP server. Keys are stored only as SHA-256 digests and can never manage
					auth, secrets, or delete resources.
				</p>
				<div style={{ fontSize: "0.86rem" }}>
					Base URL: <code>{fullBaseUrl}</code>
				</div>
			</div>

			{revealedToken ? (
				<div
					style={{
						border: "2px solid #16a34a",
						borderRadius: "10px",
						padding: "14px",
						display: "grid",
						gap: "8px",
						background: "color-mix(in srgb, #16a34a 8%, transparent)",
					}}
					data-roam-api-token-reveal=""
				>
					<strong>Copy your new API key now — it will never be shown again:</strong>
					<code style={{ wordBreak: "break-all", fontSize: "0.9rem", padding: "6px 8px", borderRadius: "6px" }}>
						{revealedToken}
					</code>
					<div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
						<Button
							density="compact"
							onClick={() => {
								void navigator.clipboard?.writeText(revealedToken).then(() => setCopied(true));
							}}
							type="button"
						>
							{copied ? "Copied!" : "Copy token"}
						</Button>
						<Button density="compact" hierarchy="secondary" onClick={() => setRevealedToken(null)} type="button">
							Done (hide)
						</Button>
					</div>
				</div>
			) : null}

			<div
				style={{
					border: "1px solid var(--border, #e2e8f0)",
					borderRadius: "10px",
					padding: "14px",
					display: "grid",
					gap: "12px",
				}}
			>
				<strong>Create API key</strong>
				<div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: "8px" }}>
					<div style={{ display: "grid", gap: "4px", fontSize: "0.84rem" }}>
						<span>Key label</span>
						<Input
							aria-label="API key label"
							onChange={(e) => setName(e.currentTarget.value)}
							placeholder="e.g. omarchy-cli, mcp-bridge, ci-runner"
							value={name}
						/>
					</div>
					<div style={{ display: "grid", gap: "4px", fontSize: "0.84rem" }}>
						<span>Expires in days (optional)</span>
						<Input
							aria-label="Expires in days"
							onChange={(e) => setExpiresDays(e.currentTarget.value)}
							placeholder="Never"
							value={expiresDays}
						/>
					</div>
				</div>

				<div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", fontSize: "0.82rem" }}>
					<span>Presets:</span>
					<Button
						density="compact"
						hierarchy="secondary"
						onClick={() => setSelectedScopes([...SCOPE_PRESETS["read-only"]!])}
						type="button"
					>
						Read-only ({SCOPE_PRESETS["read-only"]!.length})
					</Button>
					<Button
						density="compact"
						hierarchy="secondary"
						onClick={() => setSelectedScopes([...SCOPE_PRESETS.orchestrator!])}
						type="button"
					>
						Full Orchestrator ({SCOPE_PRESETS.orchestrator!.length})
					</Button>
					<Button density="compact" hierarchy="tertiary" onClick={() => setSelectedScopes([])} type="button">
						Clear
					</Button>
				</div>

				<div
					style={{
						display: "grid",
						gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))",
						gap: "6px",
						fontSize: "0.82rem",
					}}
				>
					{ALL_API_SCOPES.map((scope) => (
						<label key={scope} style={{ display: "flex", alignItems: "center", gap: "6px" }}>
							<input
								checked={selectedScopes.includes(scope)}
								onChange={() => toggleScope(scope)}
								type="checkbox"
							/>
							<code>{scope}</code>
						</label>
					))}
				</div>

				<div>
					<Button
						disabled={action.pending || !name.trim() || selectedScopes.length === 0}
						onClick={() => void createKey()}
						type="button"
					>
						Generate API key
					</Button>
				</div>
				<ErrorLine text={action.error} />
			</div>

			<div style={{ display: "grid", gap: "8px" }}>
				<strong>API Keys ({keys.length})</strong>
				{keys.length === 0 ? (
					<div style={{ fontSize: "0.86rem", color: "var(--muted, #64748b)" }}>No API keys created yet.</div>
				) : (
					keys.map((k) => {
						const revoked = k.revokedAt !== null;
						const expired = k.expiresAt !== null && k.expiresAt <= Date.now();
						return (
							<div
								key={k.id}
								style={{
									border: "1px solid var(--border, #e2e8f0)",
									borderRadius: "10px",
									padding: "10px 12px",
									display: "grid",
									gap: "6px",
									opacity: revoked || expired ? 0.65 : 1,
								}}
							>
								<div
									style={{
										display: "flex",
										alignItems: "center",
										justifyContent: "space-between",
										gap: "8px",
									}}
								>
									<div>
										<strong>{k.name}</strong> <code style={{ fontSize: "0.8rem" }}>{k.hint}</code>{" "}
										<span style={{ fontSize: "0.78rem", color: revoked || expired ? "#dc2626" : "#15803d" }}>
											· {revoked ? "Revoked" : expired ? "Expired" : "Active"}
										</span>
									</div>
									<div style={{ display: "flex", gap: "6px" }}>
										{!revoked ? (
											<Button
												density="compact"
												hierarchy="secondary"
												onClick={() => void revokeKey(k.id)}
												type="button"
											>
												Revoke
											</Button>
										) : null}
										<Button
											density="compact"
											hierarchy="tertiary"
											onClick={() => void removeKey(k.id)}
											type="button"
										>
											Remove
										</Button>
									</div>
								</div>
								<div style={{ fontSize: "0.78rem", color: "var(--muted, #64748b)" }}>
									{k.scopes.length} scopes · {k.useCount} calls
									{k.lastUsedAt ? ` · last used ${new Date(k.lastUsedAt).toLocaleString()}` : " · never used"}
									{k.expiresAt ? ` · expires ${new Date(k.expiresAt).toLocaleDateString()}` : ""}
								</div>
							</div>
						);
					})
				)}
			</div>

			<div
				style={{
					border: "1px solid var(--border, #e2e8f0)",
					borderRadius: "10px",
					padding: "12px 14px",
					display: "grid",
					gap: "10px",
				}}
			>
				<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
					<strong>Available v1 Endpoints ({ENDPOINT_CATALOG.length})</strong>
					<Button density="compact" hierarchy="tertiary" onClick={() => setShowEndpoints((v) => !v)} type="button">
						{showEndpoints ? "Hide" : "Show"}
					</Button>
				</div>
				{showEndpoints
					? groupedEndpoints.map(([cat, list]) => (
							<div key={cat} style={{ display: "grid", gap: "4px" }}>
								<strong style={{ fontSize: "0.84rem", color: "var(--muted, #64748b)" }}>{cat}</strong>
								{list.map((ep) => (
									<div
										key={`${ep.method}:${ep.path}`}
										style={{
											display: "grid",
											gridTemplateColumns: "64px 230px 1fr auto",
											gap: "8px",
											fontSize: "0.8rem",
											alignItems: "baseline",
										}}
									>
										<code>{ep.method}</code>
										<code>{ep.path}</code>
										<span style={{ color: "var(--muted, #64748b)" }}>{ep.summary}</span>
										<code style={{ fontSize: "0.74rem", opacity: 0.75 }}>{ep.scope}</code>
									</div>
								))}
							</div>
						))
					: null}
			</div>

			<div
				style={{
					border: "1px solid var(--border, #e2e8f0)",
					borderRadius: "10px",
					padding: "12px 14px",
					display: "grid",
					gap: "8px",
				}}
			>
				<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
					<strong>Recent API Audit Log ({audit.length})</strong>
					<Button density="compact" hierarchy="tertiary" onClick={() => setShowAudit((v) => !v)} type="button">
						{showAudit ? "Hide" : "Show"}
					</Button>
				</div>
				{showAudit ? (
					audit.length === 0 ? (
						<span style={{ fontSize: "0.82rem", color: "var(--muted, #64748b)" }}>No API requests yet.</span>
					) : (
						audit.slice(0, 25).map((row) => (
							<div
								key={row.requestId}
								style={{
									fontSize: "0.78rem",
									fontFamily: "ui-monospace, monospace",
									display: "flex",
									gap: "10px",
								}}
							>
								<span>{new Date(row.at).toLocaleTimeString()}</span>
								<span>{row.status}</span>
								<span>
									{row.method} {row.path}
								</span>
								<span style={{ opacity: 0.7 }}>
									key:{row.keyId || "anon"} · {row.durationMs}ms
								</span>
							</div>
						))
					)
				) : null}
			</div>
		</div>
	);
}
