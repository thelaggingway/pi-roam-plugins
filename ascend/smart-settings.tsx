import { Button, Input } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import styles from "./ascend.module.css";
import { MyTriage } from "./contract.ts";
import { History } from "./history.tsx";
import type { Shell } from "./shell.tsx";
import { defaults, type SmartConfig } from "./smart-config.ts";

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
				preview={(args, ctx) => mine.plain.previewSmart(args, ctx)}
				apply={(token, ctx) => mine.plain.applyPreview({ token }, ctx)}
				back={() => setHistory(false)}
			/>
		);
	const save = async (config: SmartConfig) => {
		const result = await action.run((ctx) => mine.plain.saveSmart({ json: JSON.stringify(config) }, ctx));
		if (result.kind === "done") back();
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

function Editor({
	history,
	shell,
	json,
	known,
	back,
	save,
	pending,
}: Props & { history: () => void; json: string; save: (config: SmartConfig) => Promise<void>; pending: boolean }) {
	const load = useAction();
	const more = shell.sessions.more;
	const [original] = useState(json);
	const [initial] = useState<SmartConfig>(() => (original ? JSON.parse(original) : defaults));
	const [config, setConfig] = useState(initial);
	const [name, setName] = useState(config.rules[0]?.name ?? "");
	const [draft, setDraft] = useState("");
	const { rules } = config;
	const rule = rules.find((item) => item.name === name);
	const update = (change: Partial<SmartConfig>) => setConfig((current) => ({ ...current, ...change }));
	const edit = (change: Partial<Pick<SmartConfig["rules"][number], "enabled" | "description">>) =>
		update({ rules: rules.map((item) => (item === rule ? { ...item, ...change } : item)) });
	const custom = draft.replace(/^[#\s]+/, "").trim();
	const duplicate = rules.some((item) => item.name.toLowerCase() === custom.toLowerCase());
	const invalid = rules.find((item) => item.enabled && !item.description.trim());
	const dirty = JSON.stringify(config) !== JSON.stringify(initial);
	const missingEngine = !!config.acp && !config.engine;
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
				if (!invalid && !stale && !missingEngine) void save(config);
			}}
		>
			<div className={styles.smartPanel}>
				<p className={styles.quietLine}>
					Automation covers private Pi sessions. Each enabled provider receives excerpts of your request and the
					final answer (up to 2,000 characters total). Manual titles are preserved.
				</p>
				<label>
					<input
						type="checkbox"
						checked={config.titles}
						onChange={(event) => update({ titles: event.currentTarget.checked })}
					/>{" "}
					Automatic titles · @qwen4-bless via Boundless (first reply)
				</label>
				<label>
					<input
						type="checkbox"
						checked={config.labels}
						onChange={(event) => update({ labels: event.currentTarget.checked })}
					/>{" "}
					Automatic labels · Jev by TypeSafe
				</label>
				<p className={styles.quietLine}>
					Jev also receives enabled label names and descriptions on the first reply and every fifth reply
					thereafter. Preview checks access to the TypeSafe provider.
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
					Private Pi worker for titles, ACP and history
					<select
						aria-label="Private Pi worker"
						value={config.engine ?? ""}
						onChange={(event) => update({ engine: event.currentTarget.value })}
					>
						<option value="">None · Pi history uses each session’s own worker</option>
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
					Choose a dedicated private local Pi session set to @qwen4-bless. After reload, send it one short message
					to start the worker. It also generates automatic Pi titles regardless of the source model and processes
					ACP and history excerpts without adding chat messages. Automation keeps the selected worker awake until
					you turn it off or change workers.
				</p>
				{missingEngine && <p role="alert">Choose a worker before enabling ACP automation.</p>}
				<Button type="button" hierarchy="secondary" disabled={pending || dirty || stale} onClick={history}>
					Review existing sessions…
				</Button>
				{dirty && <p className={styles.quietLine}>Save or discard changes before reviewing existing sessions.</p>}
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
						{rules.map((item) => (
							<option key={item.name} value={item.name}>
								{item.name}
								{item.enabled ? "" : " (off)"}
							</option>
						))}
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
				<Button type="button" hierarchy="secondary" disabled={pending} onClick={back}>
					Cancel
				</Button>
				<Button type="submit" pending={pending} disabled={!!invalid || stale || missingEngine}>
					Save settings
				</Button>
			</div>
		</form>
	);
}
