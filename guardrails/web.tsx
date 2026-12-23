// Web facet for `guardrails`:
// - Settings -> Guardrails (`preferenceSection`): manage reusable named presets (built-in + custom JSON rules).
// - Session side pane (`SessionParts` -> Guardrails): opt-in per-thread toggle (OFF by default), preset picker,
//   lock indicator/toggle, and per-thread custom JSON rules editor.

import { Button, Input } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, LockIcon, useAction, useHeld, plugin as webPlugin } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { SessionParts, type SidePartProps, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { DEFAULT_SESSION_POLICY, type GuardrailRule, GuardrailsHub, SessionGuardrails } from "./contract.ts";
import { messages } from "./messages.ts";

const guardrailsWeb = webPlugin("guardrails");
const GuardrailsPaneToken = guardrailsWeb.sidePart<undefined>("pane");
const READ_HUB = ["presets", "canConfigure"] as const;
const READ_SESSION = ["policy", "effectiveRules", "canEdit"] as const;
const NO_PARAMS = {} as const;

export default defineFacet((_host, self) => {
	preferenceSection(self, {
		name: "guardrails",
		title: messages.message("preferencesTitle"),
		icon: LockIcon,
		component: GuardrailsSettings,
	});
	self.contribute(SessionParts, [
		sidePart({
			token: GuardrailsPaneToken,
			title: messages.message("paneTitle"),
			icon: LockIcon,
			component: GuardrailsPane,
		}),
	]);
	self.contribute(Translations, messages.translations);
});

function parseRulesJson(raw: string): { ok: true; rules: GuardrailRule[] } | { ok: false; error: string } {
	const trimmed = raw.trim();
	if (trimmed === "" || trimmed === "[]") return { ok: true, rules: [] };
	try {
		const parsed = JSON.parse(trimmed) as unknown;
		if (!Array.isArray(parsed)) return { ok: false, error: "Rules must be a JSON array." };
		const out: GuardrailRule[] = [];
		for (let i = 0; i < parsed.length; i++) {
			const r = parsed[i] as Record<string, unknown>;
			if (typeof r !== "object" || r === null) return { ok: false, error: `Rule #${i + 1} must be an object.` };
			const effect = r.effect;
			if (effect !== "allow" && effect !== "deny" && effect !== "ask") {
				return { ok: false, error: `Rule #${i + 1} effect must be "allow", "deny", or "ask".` };
			}
			const tools = Array.isArray(r.tools) ? r.tools.map(String).filter(Boolean) : ["*"];
			out.push({
				id: typeof r.id === "string" && r.id.trim() ? r.id.trim() : `rule-${i + 1}`,
				effect,
				tools,
				argRegex: typeof r.argRegex === "string" ? r.argRegex : "",
				pathPrefix: typeof r.pathPrefix === "string" ? r.pathPrefix : "",
				reason: typeof r.reason === "string" ? r.reason : "",
			});
		}
		return { ok: true, rules: out };
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : "Invalid JSON." };
	}
}

function GuardrailsSettings() {
	const hold = useHeld(GuardrailsHub, NO_PARAMS, READ_HUB);
	const presets = hold.kind === "ready" ? hold.held.data.presets : [];
	const canConfigure = hold.kind === "ready" && hold.held.data.canConfigure;
	const plain = hold.kind === "ready" ? hold.held.plain : undefined;
	const action = useAction();

	const [idDraft, setIdDraft] = useState("");
	const [nameDraft, setNameDraft] = useState("");
	const [descDraft, setDescDraft] = useState("");
	const [rulesDraft, setRulesDraft] = useState(
		JSON.stringify(
			[
				{
					id: "ask-deploy",
					effect: "ask",
					tools: ["bash"],
					argRegex: "\\b(deploy|terraform apply|kubectl apply)\\b",
					pathPrefix: "",
					reason: "Confirm before running production deployment commands.",
				},
			],
			null,
			2,
		),
	);
	const [notice, setNotice] = useState<string>();
	const [parseErr, setParseErr] = useState<string>();

	const savePreset = async () => {
		if (!plain || !canConfigure) return;
		setNotice(undefined);
		setParseErr(undefined);
		const parsed = parseRulesJson(rulesDraft);
		if (!parsed.ok) {
			setParseErr(parsed.error);
			return;
		}
		if (!idDraft.trim() || !nameDraft.trim()) {
			setParseErr("Preset ID and Name are required.");
			return;
		}
		const res = await action.run((ctx) =>
			plain.savePreset(
				{
					id: idDraft.trim(),
					name: nameDraft.trim(),
					description: descDraft.trim(),
					rules: parsed.rules,
				},
				ctx,
			),
		);
		if (res.kind === "done") {
			setNotice(`Saved preset "${nameDraft.trim()}".`);
			setIdDraft("");
			setNameDraft("");
			setDescDraft("");
		}
	};

	const removePreset = async (id: string) => {
		if (!plain || !canConfigure) return;
		await action.run((ctx) => plain.deletePreset({ id }, ctx));
	};

	return (
		<div style={{ display: "grid", gap: "16px", maxWidth: "740px" }} data-guardrails-settings="">
			<p style={{ margin: 0, color: "var(--muted, #64748b)", fontSize: "0.9rem" }}>
				Declarative pre-tool rules (<code>allow</code>, <code>deny</code>, <code>ask</code>). Every thread defaults
				to <strong>Off (no rules)</strong>. Enable a preset per thread from its <strong>Guardrails</strong> side
				pane, or let a parent thread enforce and lock a preset onto child / InstaBox VM threads via{" "}
				<code>guardrails__set_policy</code>.
			</p>

			<div style={{ display: "grid", gap: "8px" }}>
				<strong>Available Presets ({presets.length})</strong>
				{presets.map((preset) => (
					<div
						key={preset.id}
						style={{
							border: "1px solid var(--border, #e2e8f0)",
							borderRadius: "10px",
							padding: "12px",
							display: "grid",
							gap: "6px",
						}}
					>
						<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
							<div>
								<strong>{preset.name}</strong> <code style={{ fontSize: "0.8rem" }}>{preset.id}</code>{" "}
								<span style={{ fontSize: "0.78rem", color: "var(--muted, #64748b)" }}>
									· {preset.builtin ? "built-in" : "custom"} · {preset.rules.length} rules
								</span>
							</div>
							{!preset.builtin && canConfigure ? (
								<Button
									density="compact"
									hierarchy="secondary"
									onClick={() => void removePreset(preset.id)}
									type="button"
								>
									Delete
								</Button>
							) : null}
						</div>
						{preset.description ? (
							<div style={{ fontSize: "0.84rem", color: "var(--muted, #64748b)" }}>{preset.description}</div>
						) : null}
					</div>
				))}
			</div>

			{canConfigure ? (
				<div
					style={{
						border: "1px solid var(--border, #e2e8f0)",
						borderRadius: "10px",
						padding: "14px",
						display: "grid",
						gap: "10px",
					}}
				>
					<strong>Create / Update Custom Preset</strong>
					<div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
						<div style={{ display: "grid", gap: "4px", fontSize: "0.84rem" }}>
							<span>Preset ID (slug)</span>
							<Input
								aria-label="Preset ID"
								onChange={(e) => setIdDraft(e.currentTarget.value)}
								placeholder="prod-safe"
								value={idDraft}
							/>
						</div>
						<div style={{ display: "grid", gap: "4px", fontSize: "0.84rem" }}>
							<span>Display Name</span>
							<Input
								aria-label="Preset Display Name"
								onChange={(e) => setNameDraft(e.currentTarget.value)}
								placeholder="Production Safe"
								value={nameDraft}
							/>
						</div>
					</div>
					<div style={{ display: "grid", gap: "4px", fontSize: "0.84rem" }}>
						<span>Description</span>
						<Input
							aria-label="Preset Description"
							onChange={(e) => setDescDraft(e.currentTarget.value)}
							placeholder="Blocks unsafe writes and asks before deploy"
							value={descDraft}
						/>
					</div>
					<label style={{ display: "grid", gap: "4px", fontSize: "0.84rem" }}>
						<span>Rules (JSON array: id, effect, tools, argRegex, pathPrefix, reason)</span>
						<textarea
							onChange={(e) => setRulesDraft(e.currentTarget.value)}
							rows={8}
							style={{
								width: "100%",
								fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
								fontSize: "0.82rem",
								padding: "8px",
								borderRadius: "6px",
								border: "1px solid var(--border, #cbd5e1)",
								background: "transparent",
								color: "inherit",
							}}
							value={rulesDraft}
						/>
					</label>
					<div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
						<Button disabled={action.pending} onClick={() => void savePreset()} type="button">
							Save Preset
						</Button>
						{notice ? <span style={{ fontSize: "0.84rem", color: "#15803d" }}>{notice}</span> : null}
					</div>
					<ErrorLine text={parseErr || action.error} />
				</div>
			) : null}
		</div>
	);
}

function GuardrailsPane({ session }: SidePartProps<undefined>) {
	const hubHold = useHeld(GuardrailsHub, NO_PARAMS, READ_HUB);
	const sessHold = useHeld(SessionGuardrails, { session }, READ_SESSION);
	const presets = hubHold.kind === "ready" ? hubHold.held.data.presets : [];
	const policy = sessHold.kind === "ready" ? sessHold.held.data.policy : DEFAULT_SESSION_POLICY;
	const effective = sessHold.kind === "ready" ? sessHold.held.data.effectiveRules : [];
	const canEdit = sessHold.kind === "ready" && sessHold.held.data.canEdit;
	const setPolicy = sessHold.kind === "ready" && canEdit ? sessHold.held.plain.setPolicy : undefined;
	const action = useAction();

	const [enabled, setEnabled] = useState(policy.enabled);
	const [presetId, setPresetId] = useState(policy.presetId);
	const [locked, setLocked] = useState(policy.locked);
	const [customJson, setCustomJson] = useState(() =>
		policy.customRules.length > 0 ? JSON.stringify(policy.customRules, null, 2) : "[]",
	);
	const [notice, setNotice] = useState<string>();
	const [parseErr, setParseErr] = useState<string>();

	useEffect(() => {
		setEnabled(policy.enabled);
		setPresetId(policy.presetId);
		setLocked(policy.locked);
		setCustomJson(policy.customRules.length > 0 ? JSON.stringify(policy.customRules, null, 2) : "[]");
	}, [policy]);

	const save = async (override?: { enabled?: boolean; presetId?: string; locked?: boolean }) => {
		if (!setPolicy) return;
		setNotice(undefined);
		setParseErr(undefined);
		const parsed = parseRulesJson(customJson);
		if (!parsed.ok) {
			setParseErr(parsed.error);
			return;
		}
		const nextEnabled = override?.enabled ?? enabled;
		const nextPreset = override?.presetId ?? presetId;
		const nextLocked = override?.locked ?? locked;
		const res = await action.run((ctx) =>
			setPolicy(
				{
					enabled: nextEnabled,
					presetId: nextPreset,
					customRules: parsed.rules,
					locked: nextLocked,
				},
				ctx,
			),
		);
		if (res.kind === "done") {
			setNotice(nextEnabled ? "Guardrails updated for this thread." : "Guardrails turned off for this thread.");
		}
	};

	return (
		<div style={{ padding: "12px", display: "grid", gap: "12px" }} data-guardrails-pane="">
			<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
				<strong style={{ fontSize: "0.95rem" }}>Thread Guardrails</strong>
				<span
					style={{
						fontSize: "0.78rem",
						fontWeight: 600,
						color: policy.enabled ? "#b45309" : "var(--muted, #64748b)",
					}}
				>
					{policy.enabled
						? `${effective.length} ${effective.length === 1 ? "rule" : "rules"}${policy.locked ? " · Locked" : ""}`
						: "Off (no rules)"}
				</span>
			</div>
			<p style={{ margin: 0, fontSize: "0.82rem", color: "var(--muted, #64748b)" }}>
				Disabled by default. Enable a preset or custom rules for this thread, or lock it so the agent cannot weaken
				its own permissions.
			</p>
			{policy.setBy ? (
				<div style={{ fontSize: "0.78rem", color: "var(--muted, #64748b)" }}>
					Set by: <code>{policy.setBy}</code>
				</div>
			) : null}

			<label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.86rem" }}>
				<input
					checked={enabled}
					disabled={!canEdit || action.pending}
					onChange={(e) => {
						const next = e.currentTarget.checked;
						setEnabled(next);
						void save({ enabled: next });
					}}
					type="checkbox"
				/>
				<span>Enable guardrails on this thread</span>
			</label>

			<label style={{ display: "grid", gap: "4px", fontSize: "0.84rem" }}>
				<span>Preset</span>
				<select
					disabled={!canEdit || !enabled}
					onChange={(e) => setPresetId(e.currentTarget.value)}
					style={{
						padding: "6px 8px",
						borderRadius: "6px",
						border: "1px solid var(--border, #cbd5e1)",
						background: "transparent",
						color: "inherit",
					}}
					value={presetId}
				>
					<option value="">None (custom rules only)</option>
					{presets.map((p) => (
						<option key={p.id} value={p.id}>
							{p.name} ({p.rules.length} rules)
						</option>
					))}
				</select>
			</label>

			<label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.84rem" }}>
				<input
					checked={locked}
					disabled={!canEdit || !enabled}
					onChange={(e) => setLocked(e.currentTarget.checked)}
					type="checkbox"
				/>
				<span>Lock policy (agent cannot disable or weaken it)</span>
			</label>

			<label style={{ display: "grid", gap: "4px", fontSize: "0.84rem" }}>
				<span>Extra thread-specific rules (JSON)</span>
				<textarea
					disabled={!canEdit || !enabled}
					onChange={(e) => setCustomJson(e.currentTarget.value)}
					rows={6}
					style={{
						width: "100%",
						fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
						fontSize: "0.8rem",
						padding: "8px",
						borderRadius: "6px",
						border: "1px solid var(--border, #cbd5e1)",
						background: "transparent",
						color: "inherit",
					}}
					value={customJson}
				/>
			</label>

			<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
				<Button density="compact" disabled={!canEdit || action.pending} onClick={() => void save()} type="button">
					Apply
				</Button>
				{notice ? <span style={{ fontSize: "0.82rem", color: "#15803d" }}>{notice}</span> : null}
			</div>
			<ErrorLine text={parseErr || action.error} />
		</div>
	);
}
