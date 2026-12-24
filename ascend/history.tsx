import { Button, Input } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useRef, useState } from "react";
import styles from "./ascend.module.css";
import css from "./history.module.css";
import type { Shell } from "./shell.tsx";
import type { SmartConfig } from "./smart-config.ts";

type Target = { id: string; acp: boolean };
type Session = Target & { key: string; name: string; projectName: string; at: number; labels: readonly string[] };
type Proposal = { name: string; title: string; labels: readonly string[]; token: string; note: string };
type Review = Session & { proposal?: Proposal; error?: string; applied?: boolean };
type Props = {
	shell: Shell;
	config: SmartConfig;
	back: () => void;
	preview: (
		args: Target & { includeAcpNames?: boolean; titles: boolean; labels: boolean; engine: string },
		ctx: Context,
	) => Promise<Proposal>;
	apply: (token: string, ctx: Context) => Promise<unknown>;
};
const pageSize = 12;
const tags = (labels: readonly string[]) => labels.map((label) => `#${label}`).join(" · ");

export function History({ shell, config, back, preview, apply }: Props) {
	const action = useAction();
	const load = useAction();
	const [includeAcpNames, setIncludeAcpNames] = useState(false);
	const [titles, setTitles] = useState(false);
	const [labels, setLabels] = useState(false);
	const [query, setQuery] = useState("");
	const [page, setPage] = useState(0);
	const [selected, setSelected] = useState(new Set<string>());
	const [reviews, setReviews] = useState<Review[]>();
	const [progress, setProgress] = useState("");
	const [busy, setBusy] = useState(false);
	const [stopping, setStopping] = useState(false);
	const running = useRef(false);
	useLayoutEffect(
		() => () => {
			running.current = false;
		},
		[],
	);
	const { sessions, acpSessions, triage } = shell;
	const more = sessions.more;
	const rules = config.rules.filter((rule) => rule.enabled).length;
	const canLabel = rules > 0;
	const sessionsNow: Session[] = reviews
		? []
		: [
				...sessions.rows
					.filter((row) => row.id !== config.engine)
					.map(({ id, name, projectName, at }) => ({ id, name, projectName, at, acp: false })),
				...acpSessions.map(({ id, name, projectName, updatedAt }) => ({
					id,
					name,
					projectName,
					at: updatedAt,
					acp: true,
				})),
			]
				.map((item) => ({ ...item, key: `${item.acp}:${item.id}`, labels: triage.labelsOf.get(item.id) ?? [] }))
				.sort((a, b) => b.at - a.at);
	const matches =
		reviews ??
		sessionsNow.filter((item) =>
			[item.name, item.projectName, item.acp ? "ACP" : "Pi", tags(item.labels)]
				.join(" ")
				.toLowerCase()
				.includes(query.trim().toLowerCase()),
		);
	const pages = Math.max(1, Math.ceil(matches.length / pageSize));
	const index = Math.min(page, pages - 1);
	const visible: Review[] = matches.slice(index * pageSize, (index + 1) * pageSize);
	const selectable = (row: Review) =>
		!reviews ? !row.acp || !!config.engine : !!row.proposal?.token && !row.applied && !row.error;
	const eligible = visible.filter(selectable);
	const chosen: Review[] = (reviews ?? sessionsNow).filter((row) => selectable(row) && selected.has(row.key));
	const choose = (rows: Review[], checked: boolean) =>
		setSelected((before) => {
			const next = new Set(before);
			for (const row of rows) {
				if (checked) next.add(row.key);
				else next.delete(row.key);
			}
			return next;
		});
	const reset = () => {
		setSelected(new Set());
		setPage(0);
		setProgress("");
	};
	const run = async () => {
		if (running.current || busy || !chosen.length) return;
		running.current = true;
		setBusy(true);
		setStopping(false);
		reset();
		const results = reviews ? [...reviews] : [];
		let count = 0;
		for (const row of chosen) {
			if (!running.current) break;
			setProgress(
				`${reviews ? "Applying" : "Previewing"} ${count + 1} of ${chosen.length} · ${row.name.slice(0, 80)}`,
			);
			const token = row.proposal?.token;
			const result = await action.run(async (ctx) => {
				if (token) {
					await apply(token, ctx);
					return { ...row, applied: true };
				}
				const proposal = await preview(
					{
						id: row.id,
						acp: row.acp,
						includeAcpNames: titles && row.acp && includeAcpNames,
						engine: config.engine ?? "",
						titles,
						labels: labels && canLabel,
					},
					ctx,
				);
				return { ...row, proposal };
			});
			const next =
				result.kind === "done"
					? result.value
					: { ...row, error: result.kind === "failed" ? result.error : "Busy. Please try again." };
			if (reviews) results[results.indexOf(row)] = next;
			else results.push(next);
			setReviews([...results]);
			count++;
		}
		setProgress(
			`${count < chosen.length ? "Stopped · " : ""}${count} of ${chosen.length} processed · ${results.filter((row) => row.applied).length} applied · ${results.filter((row) => row.error).length} errors`,
		);
		running.current = false;
		setBusy(false);
	};
	return (
		<div className={styles.sheet} data-ascend-history="">
			<div className={styles.smartPanel}>
				<strong>{reviews ? "Review proposals" : "Existing sessions"}</strong>
				{!reviews && !busy && (
					<>
						<p className={styles.quietLine}>
							Preview sends excerpts (up to 2,000 characters per provider; Jev includes the title and samples
							across completed exchanges) from selected private sessions to the providers you choose. Automation
							stays unchanged. Custom titles are protected by default.
						</p>
						<label>
							<input
								type="checkbox"
								checked={titles}
								onChange={(event) => setTitles(event.currentTarget.checked)}
							/>{" "}
							Titles · @qwen4-bless via Boundless
						</label>
						<label>
							<input
								type="checkbox"
								checked={labels && canLabel}
								disabled={!canLabel}
								onChange={(event) => setLabels(event.currentTarget.checked)}
							/>{" "}
							Labels · TypeSafe Jev
						</label>
						{titles && config.engine && (
							<label>
								<input
									type="checkbox"
									aria-label="Include existing ACP names"
									checked={includeAcpNames}
									onChange={(e) => setIncludeAcpNames(e.currentTarget.checked)}
								/>{" "}
								Include existing ACP names (even custom names) in this preview only. The current name is
								included in the excerpt.
							</label>
						)}
						<p className={styles.quietLine}>
							{!rules
								? "Save at least one enabled rule to use Jev."
								: `Preview checks TypeSafe access. Jev also receives ${rules} saved label names and descriptions. Minimum confidence ${Math.round(config.threshold * 100)}%, up to ${config.limit} labels.`}
						</p>
						<p className={styles.quietLine}>
							{config.engine
								? `Worker: ${sessions.rows.find((row) => row.id === config.engine)?.name ?? config.engine}. Its worker processes excerpts without adding chat messages.`
								: "Pi sessions use their own workers. To select ACP sessions, save a private Pi worker in settings first."}
						</p>
						<Input
							aria-label="Search sessions"
							placeholder="Search title, project, label, Pi or ACP"
							value={query}
							onChange={(event) => {
								setQuery(event.currentTarget.value);
								setPage(0);
							}}
						/>
						<ErrorLine text={sessions.error ?? load.error} />
						{more && (
							<Button
								hierarchy="secondary"
								density="compact"
								pending={load.pending}
								onClick={() => void load.run(more)}
							>
								Load older Pi sessions
							</Button>
						)}
					</>
				)}
				{reviews && (
					<p className={styles.quietLine}>
						Check each proposal you want to apply. Going back discards unapplied proposals.
					</p>
				)}
				{!busy && (
					<div className={css.controls}>
						<Button
							density="compact"
							hierarchy="secondary"
							disabled={!eligible.length}
							onClick={() => choose(eligible, true)}
						>
							Select page
						</Button>
						<Button
							density="compact"
							hierarchy="secondary"
							disabled={!selected.size}
							onClick={() => setSelected(new Set())}
						>
							Clear all
						</Button>
						<span>
							{matches.length} matched · {chosen.length} selected across all pages and searches
						</span>
					</div>
				)}
				{(!busy || reviews) && (
					<div className={css.rows} key={`${index}:${!!reviews}:${query}`}>
						{visible.map((row) => (
							<label key={row.key} className={css.row}>
								<input
									type="checkbox"
									disabled={busy || !selectable(row)}
									checked={selected.has(row.key)}
									onChange={(event) => choose([row], event.currentTarget.checked)}
								/>
								<span>
									<small>
										{row.acp ? "ACP" : "Pi"} · {row.projectName || "Global"} ·{" "}
										{new Date(row.at).toLocaleDateString()}
									</small>
									<b>{row.proposal?.name || row.name}</b>
									<span className={styles.quietLine}>{tags(row.labels) || "No labels"}</span>
									{row.proposal && (
										<>
											{row.proposal.title && <b>New title: {row.proposal.title}</b>}
											{labels && <span>Final labels: {tags(row.proposal.labels) || "None"}</span>}
											{row.proposal.note && <span>{row.proposal.note}</span>}
											{!row.proposal.token && !row.proposal.note && <span>No changes</span>}
										</>
									)}
									{row.applied && <b>Applied</b>}
									<ErrorLine text={row.error} />
								</span>
							</label>
						))}
					</div>
				)}
				{!busy && pages > 1 && (
					<div className={css.controls}>
						<Button density="compact" hierarchy="secondary" disabled={!index} onClick={() => setPage(index - 1)}>
							Previous
						</Button>
						{index + 1} / {pages}
						<Button
							density="compact"
							hierarchy="secondary"
							disabled={index + 1 >= pages}
							onClick={() => setPage(index + 1)}
						>
							Next
						</Button>
					</div>
				)}
			</div>
			<output className={css.status}>{progress}</output>
			<div className={css.controls}>
				{busy ? (
					<Button
						disabled={stopping}
						onClick={() => {
							running.current = false;
							setStopping(true);
						}}
					>
						{stopping ? "Stopping…" : "Stop after current session"}
					</Button>
				) : (
					<>
						<Button
							hierarchy="secondary"
							onClick={() => {
								if (!reviews) back();
								else {
									reset();
									setReviews(undefined);
								}
							}}
						>
							{reviews ? "Back to sessions" : "Back to settings"}
						</Button>
						<Button
							disabled={!chosen.length || (!reviews && !titles && !(labels && canLabel))}
							onClick={() => void run()}
						>
							{reviews ? "Apply selected" : "Send for preview"} ({chosen.length})
						</Button>
					</>
				)}
			</div>
		</div>
	);
}
