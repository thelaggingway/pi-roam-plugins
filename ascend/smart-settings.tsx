import { Button, Input } from "@earendil-works/elanor-react";
import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useMemo, useState } from "react";
import { usePi, useSessions } from "../shared/sessions/sessions.ts";
import { useAcpSessions } from "./acp-sessions.tsx";
import styles from "./ascend.module.css";
import { MyTriage } from "./contract.ts";
import { History } from "./history.tsx";
import { HOME } from "./route.ts";
import type { Shell } from "./shell.tsx";
import { category, defaults, groups, type SmartConfig } from "./smart-config.ts";
import { validSmart } from "./smart-policy.ts";
import { TITLE_MODEL } from "./smart-title.ts";
import { useTriage } from "./use-triage.ts";

function pickRecommendedUtilityModel(
	options: readonly { readonly provider: string; readonly model: string }[],
): { provider: string; model: string } | undefined {
	if (options.length === 0) return undefined;
	const exact = options.find((o) => o.model === TITLE_MODEL);
	if (exact) return { provider: exact.provider, model: exact.model };
	const fast = options.find((o) => /qwen.*35b|flash|mini|haiku|nano|lite/i.test(o.model));
	if (fast) return { provider: fast.provider, model: fast.model };
	return { provider: options[0]!.provider, model: options[0]!.model };
}

const read = ["smart", "smartOwner"] as const;
const params = {};
type Props = { shell: Shell; known: readonly string[]; back: () => void };

export function SmartSettings({ shell, known, back }: Props) {
	const [history, setHistory] = useState(false);
	const hold = useHeld(MyTriage, params, read);
	const mine = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(mine);
	if (!mine)
		return (
			<>
				{hold.kind === "failed" ? <ErrorLine text={hold.error} /> : <p>Loading settings…</p>}
				<Button onClick={back}>Back to labels</Button>
			</>
		);
	if (!mine.data.smartOwner)
		return (
			<>
				<p>Only the Pi owner can configure smart titles and labels.</p>
				<Button onClick={back}>Back to labels</Button>
			</>
		);
	if (history)
		return (
			<History
				key={mine.data.smart}
				shell={shell}
				config={mine.data.smart ? JSON.parse(mine.data.smart) : defaults}
				check={(session, ctx) => mine.plain.previewReady({ session }, ctx)}
				preview={(args, ctx) => mine.plain.previewSmart(args, ctx)}
				apply={(token, ctx) => mine.plain.applyPreview({ token }, ctx)}
				back={() => setHistory(false)}
			/>
		);
	const save = async (config: SmartConfig, review = false) => {
		const result = await action.run((ctx) =>
			mine.plain.saveSmart({ json: JSON.stringify(config), provision: !!config.acp }, ctx),
		);
		if (result.kind === "done") {
			if (review) setHistory(true);
			else back();
		}
	};
	return (
		<>
			<Editor
				history={() => setHistory(true)}
				shell={shell}
				json={mine.data.smart}
				known={known}
				back={back}
				save={save}
				pending={action.pending}
			/>
			<ErrorLine text={action.error} />
		</>
	);
}

/** Standalone Settings → Preferences section for Smart Titles & Labels with live worker health status. */
export function SmartPreferences() {
	const pi = usePi();
	const sessions = useSessions(pi);
	const acp = useAcpSessions(pi);
	const triage = useTriage();
	const hold = useHeld(MyTriage, params, read);
	const mine = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(mine);
	const [savedNotice, setSavedNotice] = useState(false);
	const [history, setHistory] = useState(false);
	const sessionById = useMemo(() => new Map(sessions.rows.map((s) => [s.id, s])), [sessions.rows]);

	if (pi === PI_WORKSPACE || !mine) {
		return hold.kind === "failed" ? <ErrorLine text={hold.error} /> : <p>Loading Smart Titles &amp; Labels…</p>;
	}
	if (!mine.data.smartOwner) {
		return <p>Only the Pi owner can configure smart titles and labels.</p>;
	}
	const parsed = validSmart(mine.data.smart) ?? defaults;
	const enabled = parsed.titles || parsed.labels;
	const workerPresent = Boolean(parsed.engine && sessions.rows.some((r) => r.id === parsed.engine));
	const healthLabel = !enabled
		? "Off"
		: !parsed.acp
			? "Active · Pi threads only (enable ACP below for ACP titles & labels)"
			: workerPresent
				? "Active · Pi + ACP (private utility worker configured)"
				: "Needs attention · ACP utility worker not loaded";
	const healthColor = !enabled ? "#94a3b8" : parsed.acp && workerPresent ? "#16a34a" : "#d97706";

	const historyShell = { pi, sessions, sessionById, acpSessions: acp.items, triage, spot: HOME };

	if (history) {
		return (
			<div data-ascend-smart-preferences="" style={{ maxWidth: 680 }}>
				{acp.watch}
				<History
					key={mine.data.smart}
					shell={historyShell}
					config={parsed}
					check={(session, ctx) => mine.plain.previewReady({ session }, ctx)}
					preview={(args, ctx) => mine.plain.previewSmart(args, ctx)}
					apply={(token, ctx) => mine.plain.applyPreview({ token }, ctx)}
					back={() => setHistory(false)}
				/>
			</div>
		);
	}

	const save = async (config: SmartConfig, review = false) => {
		setSavedNotice(false);
		const result = await action.run((ctx) =>
			mine.plain.saveSmart({ json: JSON.stringify(config), provision: !!config.acp }, ctx),
		);
		if (result.kind === "done") {
			if (review) setHistory(true);
			else setSavedNotice(true);
		}
	};

	const minimalShell = { pi, sessions } as Pick<Shell, "pi" | "sessions">;

	return (
		<div
			data-ascend-smart-preferences=""
			style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 640 }}
		>
			<div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
				<span
					aria-hidden="true"
					style={{
						width: 9,
						height: 9,
						borderRadius: "50%",
						background: healthColor,
						display: "inline-block",
						flexShrink: 0,
					}}
				/>
				<strong>{healthLabel}</strong>
			</div>
			<Editor
				history={() => setHistory(true)}
				key={mine.data.smart}
				shell={minimalShell}
				json={mine.data.smart}
				known={[]}
				save={save}
				pending={action.pending}
			/>
			{savedNotice ? <output style={{ fontSize: 13 }}>Smart titles &amp; labels settings saved.</output> : null}
			<ErrorLine text={action.error} />
		</div>
	);
}

function Editor({
	history,
	shell,
	json,
	known,
	back,
	save,
	pending,
}: {
	shell: Pick<Shell, "pi" | "sessions">;
	known: readonly string[];
	back?: () => void;
	history?: () => void;
	json: string;
	save: (config: SmartConfig, review?: boolean) => Promise<void>;
	pending: boolean;
}) {
	const load = useAction();
	const more = shell.sessions.more;
	const [original] = useState(json);
	const [initial] = useState<SmartConfig>(() => (original ? JSON.parse(original) : defaults));
	const [config, setConfig] = useState(initial);
	const offered = useSessionModels(shell.pi, "new");
	const modelOptions = useMemo(() => {
		if (offered.kind !== "ready") return [];
		const out: { key: string; provider: string; providerName: string; model: string; label: string }[] = [];
		for (const row of offered.rows) {
			for (const m of row.models) {
				out.push({
					key: `${row.provider}\0${m.model}`,
					provider: row.provider,
					providerName: row.name,
					model: m.model,
					label: `${row.name} · ${m.model}`,
				});
			}
		}
		return out;
	}, [offered]);
	const recommended = useMemo(() => pickRecommendedUtilityModel(modelOptions), [modelOptions]);
	const selectedModelKey = config.model ? `${config.model.provider}\0${config.model.model}` : "";
	const [name, setName] = useState(config.rules[0]?.name ?? "");
	const [draft, setDraft] = useState("");
	const { rules } = config;
	const rule = rules.find((item) => item.name === name);
	const update = (change: Partial<SmartConfig>) => setConfig((current) => ({ ...current, ...change }));
	const toggleAutomation = (field: "titles" | "labels", checked: boolean) => {
		setConfig((current) => ({
			...current,
			[field]: checked,
			...(checked && current.acp === undefined ? { acp: true } : {}),
			...(checked && !current.model && recommended ? { model: recommended } : {}),
		}));
	};
	const edit = (change: Partial<Pick<SmartConfig["rules"][number], "enabled" | "description">>) =>
		update({ rules: rules.map((item) => (item === rule ? { ...item, ...change } : item)) });
	const custom = draft.replace(/^[#\s]+/, "").trim();
	const duplicate = rules.some((item) => item.name.toLowerCase() === custom.toLowerCase());
	const invalid = rules.find((item) => item.enabled && !item.description.trim());
	const dirty = JSON.stringify(config) !== JSON.stringify(initial);
	const automatic = !config.engine && config.acp;
	const stale = json !== original && !pending;
	const add = () => {
		update({ rules: [...rules, { name: custom, description: "", enabled: true }] });
		setName(custom);
		setDraft("");
	};
	return (
		<form
			className={styles.sheet}
			data-ascend-smart=""
			onSubmit={(event) => {
				event.preventDefault();
				if (!invalid && !stale) void save(config);
			}}
		>
			<div className={styles.smartPanel}>
				<p className={styles.quietLine}>
					Automation covers private Pi and ACP sessions. Providers receive up to 2,000 characters each. Manual
					titles are always preserved.
				</p>
				<label>
					Utility model (for titles &amp; fallback labels when TypeSafe Jev is absent)
					<select
						aria-label="Utility model"
						value={selectedModelKey}
						onChange={(event) => {
							const val = event.currentTarget.value;
							if (!val) {
								const { model: _drop, ...rest } = config;
								setConfig(rest);
								return;
							}
							const [provider, model] = val.split("\0");
							if (provider && model) update({ model: { provider, model } });
						}}
					>
						<option value="">Legacy @qwen4-bless preset (Boundless)</option>
						{config.model && !modelOptions.some((o) => o.key === selectedModelKey) && (
							<option value={selectedModelKey}>{config.model.model} (saved)</option>
						)}
						{modelOptions.map((o) => (
							<option key={o.key} value={o.key}>
								{o.label}
							</option>
						))}
					</select>
				</label>
				<label>
					<input
						type="checkbox"
						checked={config.titles}
						onChange={(event) => toggleAutomation("titles", event.currentTarget.checked)}
					/>{" "}
					Automatic titles · {config.model ? config.model.model : "@qwen4-bless"} (first reply)
				</label>
				<label>
					<input
						type="checkbox"
						checked={config.labels}
						onChange={(event) => toggleAutomation("labels", event.currentTarget.checked)}
					/>{" "}
					Automatic labels · TypeSafe Jev{config.model ? ` (or ${config.model.model} fallback)` : ""}
				</label>
				<p className={styles.quietLine}>
					Classifier receives enabled label names and descriptions on the first reply and every fifth reply
					thereafter.
				</p>
				<label>
					<input
						type="checkbox"
						checked={config.acp ?? false}
						onChange={(event) => update({ acp: event.currentTarget.checked })}
					/>{" "}
					Include private ACP sessions in automation
				</label>
				<label>
					Processing worker
					<select
						aria-label="Private Pi worker"
						value={config.engine ?? ""}
						onChange={(event) => update({ engine: event.currentTarget.value })}
					>
						<option value="">
							{config.acp ? "Create a private utility worker automatically" : "Each Pi session’s own worker"}
						</option>
						{config.engine && !shell.sessions.rows.some((row) => row.id === config.engine) && (
							<option value={config.engine}>Saved session (not loaded)</option>
						)}
						{shell.sessions.rows.map((row) => (
							<option key={row.id} value={row.id}>
								{row.projectName} · {row.name} · {row.id.slice(-6)}
							</option>
						))}
					</select>
				</label>
				{more && (
					<Button
						type="button"
						hierarchy="secondary"
						density="compact"
						pending={load.pending}
						onClick={() => void load.run(more)}
					>
						Load older Pi sessions
					</Button>
				)}
				<ErrorLine text={load.error} />
				<p className={styles.quietLine}>
					{automatic
						? "Saving creates a private local @qwen4-bless session and sends one short startup request. No manual setup needed."
						: config.engine
							? "Automation keeps the selected worker awake. After a restart, send it one short message to resume."
							: "Each private Pi session uses its own provider access after it answers. No extra session or startup message. This includes remote Pi sessions."}
				</p>
				{history ? (
					<Button
						type="button"
						hierarchy="secondary"
						disabled={pending || !!invalid || stale}
						onClick={() => (dirty ? void save(config, true) : history())}
					>
						{dirty ? "Save & review existing sessions…" : "Review existing sessions…"}
					</Button>
				) : null}
				<label>
					Minimum confidence · {Math.round(config.threshold * 100)}%
					<input
						type="range"
						min={0}
						max={100}
						value={Math.round(config.threshold * 100)}
						onChange={(event) => update({ threshold: event.currentTarget.valueAsNumber / 100 })}
					/>
				</label>
				<label>
					Maximum automatic labels · {config.limit}
					<input
						type="range"
						min={1}
						max={10}
						value={config.limit}
						onChange={(event) => update({ limit: event.currentTarget.valueAsNumber })}
					/>
				</label>
				<label>
					Label rules · {rules.filter((item) => item.enabled).length} of {rules.length} enabled
					<select aria-label="Label rules" value={name} onChange={(event) => setName(event.currentTarget.value)}>
						{[...Object.keys(groups), "Custom"].map((group) => {
							const items = rules.filter((item) => category(item.name) === group);
							return items.length ? (
								<optgroup key={group} label={group}>
									{items.map((item) => (
										<option key={item.name} value={item.name}>
											{item.name}
											{item.enabled ? "" : " (off)"}
										</option>
									))}
								</optgroup>
							) : null;
						})}
					</select>
				</label>
				{rule && (
					<>
						<label>
							<input
								type="checkbox"
								checked={rule.enabled}
								onChange={(event) => edit({ enabled: event.currentTarget.checked })}
							/>{" "}
							Allow Jev to assign #{rule.name}
						</label>
						<label>
							When to apply this label
							<textarea
								rows={3}
								maxLength={300}
								placeholder="Describe the threads that should get this label…"
								value={rule.description}
								onChange={(event) => edit({ description: event.currentTarget.value })}
							/>
						</label>
						{!defaults.rules.some((item) => item.name === rule.name) && (
							<Button
								type="button"
								hierarchy="secondary"
								density="compact"
								onClick={() => {
									const next = rules.filter((item) => item !== rule);
									update({ rules: next });
									setName(next[0]?.name ?? "");
								}}
							>
								Remove custom rule
							</Button>
						)}
					</>
				)}
				<div className={styles.wallpaperUrlRow}>
					<Input
						aria-label="Custom rule name"
						list="ascend-known-labels"
						placeholder="Existing or new label"
						value={draft}
						maxLength={32}
						onChange={(event) => setDraft(event.currentTarget.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter") event.preventDefault();
						}}
					/>
					<datalist id="ascend-known-labels">
						{known.map((label) => (
							<option key={label} value={label}>
								{label}
							</option>
						))}
					</datalist>
					<Button
						type="button"
						hierarchy="secondary"
						density="compact"
						disabled={!custom || custom.includes(",") || duplicate || rules.length >= 64}
						onClick={add}
					>
						Add rule
					</Button>
				</div>
				{duplicate && <p className={styles.quietLine}>This label already has a rule.</p>}
				{invalid && <p role="alert">Add a description for #{invalid.name} or disable its rule.</p>}
				{stale && <p role="alert">Settings changed elsewhere. Go back and reopen to load the latest version.</p>}
			</div>
			<div className={styles.sheetFoot}>
				{back ? (
					<Button type="button" hierarchy="secondary" disabled={pending} onClick={back}>
						Cancel
					</Button>
				) : null}
				<Button type="submit" pending={pending} disabled={!!invalid || stale}>
					Save settings
				</Button>
			</div>
		</form>
	);
}
