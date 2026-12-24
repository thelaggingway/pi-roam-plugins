import { Button, Input } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import styles from "./ascend.module.css";
import { MyTriage } from "./contract.ts";
import { defaults, type SmartConfig } from "./smart-config.ts";

const read = ["smart", "smartOwner", "jevReady"] as const;
const params = {};
type Props = { known: readonly string[]; back: () => void };

export function SmartSettings({ known, back }: Props) {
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
	const save = async (config: SmartConfig) => {
		const result = await action.run((ctx) => mine.plain.saveSmart({ json: JSON.stringify(config) }, ctx));
		if (result.kind === "done") back();
	};
	return (
		<>
			<Editor
				jevReady={mine.data.jevReady}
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
	jevReady,
	json,
	known,
	back,
	save,
	pending,
}: Props & { jevReady: boolean; json: string; save: (config: SmartConfig) => Promise<void>; pending: boolean }) {
	const [original] = useState(json);
	const [config, setConfig] = useState<SmartConfig>(() => (original ? JSON.parse(original) : defaults));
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
				void save(config);
			}}
		>
			<div className={styles.smartPanel}>
				<p className={styles.quietLine}>
					Applies to your private Pi sessions, not shared or ACP threads. Each enabled provider receives up to
					2,000 characters from your latest request and the final answer. Leave both off to avoid these external
					requests.
				</p>
				<label>
					<input
						type="checkbox"
						checked={config.titles}
						onChange={(event) => update({ titles: event.currentTarget.checked })}
					/>{" "}
					Automatic titles · Qwen4 via Boundless (first reply)
				</label>
				<label>
					<input
						type="checkbox"
						checked={config.labels}
						disabled={!jevReady && !config.labels}
						onChange={(event) => update({ labels: event.currentTarget.checked })}
					/>{" "}
					Automatic labels · Jev by TypeSafe
				</label>
				<p className={styles.quietLine}>
					Jev also receives enabled label names and descriptions on the first reply and every fifth reply
					thereafter. {jevReady ? "Jev key configured." : "Jev key not configured."}
				</p>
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
					<select value={name} onChange={(event) => setName(event.currentTarget.value)}>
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
				<Button type="submit" pending={pending} disabled={!!invalid || stale}>
					Save settings
				</Button>
			</div>
		</form>
	);
}
