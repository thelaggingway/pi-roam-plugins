import { PI_WORKSPACE, type SessionId, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, HostedView, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useEffect, useId, useState } from "react";
import { AcpSessionView } from "../acp/contract.ts";
import type { AscendViewProps } from "../ascend/contract.web.ts";
import { EffortBoundary, useEfforts } from "../composer/effort-feed.tsx";
import { levelsFor } from "../composer/efforts.ts";
import { acpKey, isAcp, Presets } from "../composer/presets.ts";
import { useAcpProviders } from "../shared/acp-providers.tsx";
import { BrowsableFolderInput } from "../shared/folder-picker.tsx";
import { usePi } from "../shared/sessions/sessions.ts";
import { MainTalk } from "../shared/sessions/talk.tsx";
import { type Scope, valid } from "./access.ts";
import { active, occupying, priority, senior } from "./policy.ts";
import styles from "./spaces.module.css";
import { LIMIT, type Policy, type Profile, type Space, Spaces, type Thread } from "./spaces.ts";
import { Swarm } from "./swarm.tsx";

const READ = ["board"] as const;
const params = {};
type Candidate = Omit<Profile, "role">;
function useCandidates(pi: WorkspaceId) {
	const [presets, setPresets] = usePreference(Presets);
	const offered = useSessionModels(pi, "new");
	const rows = offered.kind === "ready" ? offered.rows : [];
	const efforts = useEfforts();
	const acp = useAcpProviders(pi);
	const candidates: Candidate[] = [];
	for (const p of presets) {
		const native = rows.filter(
			(r) => (!p.provider || p.provider === r.provider) && r.models.some((m) => m.model === p.model),
		);
		const provider = p.provider || (native.length === 1 ? native[0]!.provider : "");
		const available: readonly string[] = isAcp(p)
			? (acp.providers
					.find((r) => acpKey(r.providerId) === p.provider && r.ready)
					?.models.find((m) => m.id === p.model)?.thoughtLevels ?? [])
			: levelsFor(efforts, rows, provider, p.model);
		const levels = priority.filter((l) => available.includes(l));
		if (levels.length && provider) candidates.push({ alias: p.alias, model: p.model, provider, levels });
	}
	return { presets, setPresets, rows, efforts, acpProviders: acp.providers, candidates, watch: acp.watch };
}
function Manage({
	space,
	authorize,
	replace,
	revoke,
	recover,
	busy,
}: {
	space: Space;
	authorize: (scope: Scope) => void;
	replace: (profile: Profile) => void;
	revoke: () => void;
	recover: () => void;
	busy: boolean;
}) {
	const { candidates, watch } = useCandidates(space.policy.workspace);
	const [vm, setVm] = useState(false);
	const [replacement, setReplacement] = useState("");
	const choice = candidates.find((c) => c.alias === replacement);
	const grant = space.permit;
	const running = space.last?.status === "running";
	return (
		<>
			{watch}
			{space.last && (
				<small>
					Last round · {space.last.status} · {new Date(space.last.started).toLocaleString()}
				</small>
			)}
			{running && (
				<button type="button" disabled={busy} onClick={recover}>
					Check interrupted run
				</button>
			)}
			{grant && (
				<div className={styles.permit}>
					<b>{grant.until <= Date.now() ? "Expired" : `${grant.remaining} assignments left`}</b>
					<small>
						Until {new Date(grant.until).toLocaleString()} ·{" "}
						{grant.scope.vm ? `Development · ${grant.scope.vm.boxes} VM limit` : "Analysis only"}
					</small>
					<button data-swarm-revoke="" type="button" onClick={revoke}>
						Revoke and stop round
					</button>
				</div>
			)}
			{!running && (
				<details>
					<summary data-grant-settings="">Swarm authorization</summary>
					<form
						className={styles.task}
						onSubmit={(e) => {
							e.preventDefault();
							const data = new FormData(e.currentTarget);
							authorize({
								minutes: Number(data.get("minutes")),
								jobs: Number(data.get("jobs")),
								...(vm
									? {
											vm: {
												snapshot: String(data.get("snapshot")).trim(),
												repo: String(data.get("repo")).trim(),
												boxes: Number(data.get("boxes")),
											},
										}
									: {}),
							});
						}}
					>
						<p>
							Authorize repeated objectives for this space and Lead only. Starting a team objective shares its
							goal and task with selected profiles and returns answers to the Lead. Provider permissions stay in
							effect.
						</p>
						{space.policy.profiles.map((p) => (
							<small key={p.alias}>
								{p.role} · {p.alias} · {p.model} · {p.provider} · {p.levels.join(" / ")}
							</small>
						))}
						<small>{space.policy.folder && `ACP host: ${space.policy.folder}`}</small>
						<label>
							Duration
							<select name="minutes" defaultValue="240">
								<option value="60">1 hour</option>
								<option value="240">4 hours</option>
								<option value="480">8 hours</option>
								<option value="1440">24 hours</option>
							</select>
						</label>
						<label>
							Assignment budget
							<input type="number" name="jobs" min={1} max={300} defaultValue={30} required />
						</label>
						<label>
							<input type="checkbox" checked={vm} onChange={(e) => setVm(e.currentTarget.checked)} /> Allow paid
							InstaBox development
						</label>
						{vm && (
							<>
								<small>
									Native execution only. Use a trusted snapshot with an existing Git checkout. Shared VM by
									default, dedicated for conflicts. Each box requests 4 vCPU / 8 GB. Auto-suspend after 10
									minutes; no automatic destruction.
								</small>
								<label>
									Snapshot ID
									<input required name="snapshot" placeholder="snap_…" />
								</label>
								<label>
									Repository in snapshot
									<input required name="repo" placeholder="/data/workspace" />
								</label>
								<label>
									Maximum retained boxes
									<input required type="number" min={1} max={3} name="boxes" defaultValue={1} />
								</label>
							</>
						)}
						<button disabled={busy} type="submit" data-swarm-authorize="">
							{grant ? "Replace authorization" : "Save authorization"}
						</button>
					</form>
				</details>
			)}
			{!running && (
				<details>
					<summary>Change Lead</summary>
					<small>
						Starts a new conversation. Keeps old threads, removes the selected alias from worker rotation and
						revokes prior authorization. No history is replayed.
					</small>
					<select
						aria-label="New Lead"
						value={replacement}
						onChange={(e) => setReplacement(e.currentTarget.value)}
					>
						<option value="">Choose preset</option>
						{candidates
							.filter((c) => !c.provider.startsWith("acp:") || space.policy.folder)
							.map((c) => (
								<option key={c.alias} value={c.alias}>
									@{c.alias} · {c.model}
								</option>
							))}
					</select>
					<button
						type="button"
						disabled={busy || !choice}
						onClick={() => choice && replace({ ...choice, role: "lead" })}
					>
						Start new Lead
					</button>
				</details>
			)}
		</>
	);
}
function suggestAlias(model: string, taken: ReadonlySet<string>): string {
	const raw =
		model
			.split("/")
			.pop()
			?.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-|-$/g, "")
			.slice(0, 16) || "model";
	if (!taken.has(raw)) return raw;
	for (let n = 2; n < 50; n++) {
		const next = `${raw.slice(0, 13)}-${n}`;
		if (!taken.has(next)) return next;
	}
	return `${raw.slice(0, 12)}-${Date.now().toString(36).slice(-3)}`;
}

function Setup({ pi, save, busy }: { pi: WorkspaceId; save: (p: Policy) => void; busy: boolean }) {
	const { presets, setPresets, rows, efforts, acpProviders, candidates, watch } = useCandidates(pi);
	const [name, setName] = useState("");
	const [folder, setFolder] = useState(() => {
		try {
			return localStorage.getItem("ascend.acp-folder.v1")?.trim() || "/data/home";
		} catch {
			return "/data/home";
		}
	});
	const folderInputId = useId();
	const [goal, setGoal] = useState("");
	const [limit, setLimit] = useState(LIMIT);
	const [lead, setLead] = useState<string>();
	const [fixed, setFixed] = useState<Record<string, string>>({});
	const [roles, setRoles] = useState<Record<string, string>>({});
	const [addPick, setAddPick] = useState("");
	const [addAlias, setAddAlias] = useState("");
	const savePreset = useAction();
	const addableModels: {
		key: string;
		label: string;
		provider: string;
		model: string;
		acp: boolean;
		thinking: "medium" | "high" | "xhigh";
		acpLevel?: string;
	}[] = [];
	for (const r of rows) {
		for (const m of r.models) {
			const avail = levelsFor(efforts, rows, r.provider, m.model);
			const eligible = priority.filter((l) => avail.includes(l));
			if (eligible.length === 0) continue;
			const pickLevel = (eligible.includes("high") ? "high" : eligible[0]!) as "medium" | "high" | "xhigh";
			addableModels.push({
				key: `${r.provider}\0${m.model}`,
				label: `${r.name} · ${m.model}`,
				provider: r.provider,
				model: m.model,
				acp: false,
				thinking: pickLevel,
			});
		}
	}
	for (const p of acpProviders) {
		if (!p.ready) continue;
		for (const m of p.models) {
			const levels = m.thoughtLevels ?? [];
			const eligible = priority.filter((l) => levels.includes(l));
			if (eligible.length === 0) continue;
			addableModels.push({
				key: `${acpKey(p.providerId)}\0${m.id}`,
				label: `ACP · ${p.name} · ${m.name || m.id}`,
				provider: acpKey(p.providerId),
				model: m.id,
				acp: true,
				thinking: "high",
				acpLevel: eligible.includes("high") ? "high" : eligible[0]!,
			});
		}
	}
	const takenAliases = new Set(presets.map((p) => p.alias.toLowerCase()));
	const pickedAdd = addableModels.find((m) => m.key === addPick);
	const cleanAlias = addAlias.trim().replace(/^@+/, "").toLowerCase();
	const canAddPreset =
		pickedAdd !== undefined &&
		/^[a-z0-9][a-z0-9._-]{0,23}$/.test(cleanAlias) &&
		!takenAliases.has(cleanAlias) &&
		presets.length < 24;
	const selected =
		lead ??
		candidates.find((p) => p.model === "gemini-4-neon-medium" && p.provider.startsWith("acp:"))?.alias ??
		candidates[0]?.alias ??
		"";
	const profiles: Profile[] = [];
	const options = candidates.map((p) => {
		const builder = !senior(p.model) && p.levels.some((l) => l !== "medium");
		const role =
			p.alias === selected
				? "lead"
				: (roles[p.alias] ??
					(builder && /deepseek.*flash|mistral-5-0-flash/i.test(p.model)
						? "build"
						: senior(p.model)
							? "review"
							: "off"));
		const allowed = p.levels.filter((l) => role !== "build" || l !== "medium");
		const pinned = allowed.find((l) => l === fixed[p.alias]);
		if (role === "lead" || role === "review" || (builder && role === "build"))
			profiles.push({ ...p, role, levels: pinned ? [pinned] : allowed });
		return (
			<div className={styles.profile} key={p.alias}>
				<span>
					<b>@{p.alias}</b>
					<small>
						{p.provider.startsWith("acp:") ? "ACP" : "Pi"} · {p.model} · {allowed.join(" / ")}
					</small>
				</span>
				{role === "lead" ? (
					<b>Lead</b>
				) : (
					<select
						aria-label={`Role for ${p.alias}`}
						value={role}
						onChange={(e) => setRoles({ ...roles, [p.alias]: e.currentTarget.value })}
					>
						<option value="off">Off</option>
						{builder && <option value="build">Execution</option>}
						<option value="review">Review</option>
					</select>
				)}
				{role !== "off" && allowed.length > 1 && (
					<select
						aria-label={`Reasoning for ${p.alias}`}
						value={pinned ?? ""}
						onChange={(e) => setFixed({ ...fixed, [p.alias]: e.currentTarget.value })}
					>
						<option value="">Adaptive</option>
						{allowed.map((l) => (
							<option key={l} value={l}>
								Fixed · {l}
							</option>
						))}
					</select>
				)}
			</div>
		);
	});
	const needsFolder = profiles.some((p) => p.provider.startsWith("acp:"));
	return (
		<div className={styles.scroll}>
			{watch}
			<form
				data-space-setup=""
				className={styles.form}
				onSubmit={(e) => {
					e.preventDefault();
					if (!busy)
						save({ workspace: pi, name: name.trim(), goal, profiles, folder: needsFolder ? folder : "", limit });
				}}
			>
				<h2>New Swarm</h2>
				<p>
					Choose a Lead and a reusable pool. Creating a space opens an empty Lead conversation. No worker, VM or
					message starts automatically.
				</p>
				<label>
					Name
					<input required maxLength={80} value={name} onChange={(e) => setName(e.currentTarget.value)} />
				</label>
				<label>
					Goal
					<textarea
						maxLength={4000}
						value={goal}
						onChange={(e) => setGoal(e.currentTarget.value)}
						placeholder="What should this space accomplish?"
					/>
				</label>
				<label>
					Lead
					<select required value={selected} onChange={(e) => setLead(e.currentTarget.value)}>
						<option value="">Choose a saved profile</option>
						{candidates.map((p) => (
							<option key={p.alias} value={p.alias}>
								@{p.alias} · {p.model}
							</option>
						))}
					</select>
				</label>
				<h3>Model pool</h3>
				<p>
					From your saved presets. Execution starts at High or above. Lead and review prefer Medium. Complex tasks
					use the highest listed level. A role routes tasks, not tool permissions.
				</p>
				{options}
				{addableModels.length > 0 && (
					<details data-swarm-add-preset="" open={candidates.length === 0}>
						<summary>＋ Add model to pool</summary>
						<div className={styles.task}>
							<select
								aria-label="Model to add to pool"
								value={addPick}
								onChange={(e) => {
									const next = e.currentTarget.value;
									setAddPick(next);
									const found = addableModels.find((m) => m.key === next);
									if (found) setAddAlias(suggestAlias(found.model, takenAliases));
								}}
							>
								<option value="">Choose a live native or ACP model…</option>
								{addableModels.map((m) => (
									<option key={m.key} value={m.key}>
										{m.label}
									</option>
								))}
							</select>
							<input
								aria-label="Preset alias"
								maxLength={24}
								placeholder="alias (e.g. worker, reviewer)"
								value={addAlias}
								onChange={(e) => setAddAlias(e.currentTarget.value)}
							/>
							<button
								type="button"
								disabled={!canAddPreset || savePreset.pending}
								onClick={() => {
									if (!pickedAdd || !canAddPreset) return;
									const next = [
										...presets,
										{
											alias: cleanAlias,
											provider: pickedAdd.provider,
											model: pickedAdd.model,
											thinking: pickedAdd.thinking,
											...(pickedAdd.acp && pickedAdd.acpLevel ? { acpLevel: pickedAdd.acpLevel } : {}),
										},
									];
									void savePreset.overlap((ctx) => setPresets(next, ctx));
									setAddPick("");
									setAddAlias("");
								}}
							>
								Save @{cleanAlias || "preset"} to pool
							</button>
						</div>
					</details>
				)}
				{presets.length > candidates.length && (
					<small>
						Unavailable or ambiguous presets:{" "}
						{presets
							.filter((p) => !candidates.some((c) => c.alias === p.alias))
							.map((p) => p.alias)
							.join(", ")}
					</small>
				)}
				{needsFolder && (
					<label htmlFor={folderInputId}>
						ACP host folder
						<BrowsableFolderInput
							id={folderInputId}
							onChange={setFolder}
							placeholder="/absolute/path"
							required
							value={folder}
							workspace={pi}
						/>
					</label>
				)}
				<label>
					Concurrent assignments
					<input
						type="number"
						min={1}
						max={LIMIT}
						required
						value={limit}
						onChange={(e) => setLimit(Number(e.currentTarget.value))}
					/>
				</label>
				<p>
					Pi threads use private scratch sessions. ACP threads use Global visibility and the folder above. Existing
					tool permissions apply. VM development requires separate authorization.
				</p>
				{(() => {
					const blockReason = !name.trim()
						? "Enter a name to create the space."
						: !profiles.some((p) => p.role === "lead")
							? "Add or select a Lead model above."
							: needsFolder && !folder.startsWith("/")
								? "Enter an absolute ACP host folder path (starting with /)."
								: undefined;
					return (
						<>
							<button type="submit" disabled={busy || pi === PI_WORKSPACE || blockReason !== undefined}>
								Create space
							</button>
							{blockReason ? <small>{blockReason}</small> : null}
						</>
					);
				})()}
			</form>
		</div>
	);
}
function Conversation({ t }: { t: Thread }) {
	if (!t.target) return <p>{t.phase === "failed" ? "Thread could not be created." : "Opening thread…"}</p>;
	return t.kind === "pi" ? (
		<MainTalk session={t.target as SessionId} />
	) : (
		<HostedView
			onPiece={() => {}}
			piece={[]}
			target={{ kind: "thing", workspace: t.workspace as WorkspaceId, thing: t.target as ThingId }}
			view={AcpSessionView}
		/>
	);
}
export function GroupedWorkers({ children }: { children: (ids: ReadonlySet<string>) => React.ReactNode }) {
	const hold = useHeld(Spaces, params, READ);
	const board = hold.kind === "ready" ? hold.held.data.board : undefined;
	return children(
		new Set(
			board?.spaces.flatMap((s) => s.threads.filter((t) => t.role !== "lead" && t.target).map((t) => t.target)),
		),
	);
}
export function SwarmView(props: AscendViewProps) {
	const { piece, onPiece } = props;
	const pi = usePi();
	const hold = useHeld(Spaces, params, READ);
	const mine = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(mine);
	const controls = useAction(mine);
	const round = useAction(mine);
	const [panel, setPanel] = useState("");
	const [tab, setTab] = useState("open");
	const [search, setSearch] = useState("");
	const [page, setPage] = useState(1);
	const expires = mine?.data.board.spaces.find((s) => s.key === piece[1])?.permit?.until;
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		setNow(Date.now());
		if (!expires || expires <= Date.now()) return;
		const timer = setTimeout(() => setNow(Date.now()), expires - Date.now() + 1);
		return () => clearTimeout(timer);
	}, [expires]);
	const go = (...path: string[]) => {
		setPanel("");
		setSearch("");
		setPage(1);
		setTab("open");
		onPiece(path, "push");
	};
	if (piece[0] === "classic" || (piece[0] && !["new", "space"].includes(piece[0])))
		return (
			<div className={styles.classic}>
				<button type="button" onClick={() => go()}>
					← Spaces
				</button>
				<Swarm
					{...props}
					piece={piece[0] === "classic" ? piece.slice(1) : piece}
					onPiece={(path, how) => onPiece(["classic", ...path], how)}
				/>
			</div>
		);
	if (!mine) return <p>{hold.kind === "failed" ? hold.error : "Loading spaces…"}</p>;
	const board = mine.data.board;
	const space = board.spaces.find((s) => s.key === piece[1]);
	const lead = space?.threads.find((t) => t.role === "lead");
	const current =
		space?.threads.find((t) => t.key === piece[2]) ?? space?.former?.find((t) => t.key === piece[2]) ?? lead;
	const permit = valid(space?.permit, space?.permit?.id, now) ? space?.permit : undefined;
	const visible =
		space?.threads.filter(
			(t) =>
				t.role !== "lead" &&
				(tab === "archived" ? t.archived : !t.archived && (tab !== "active" || occupying(t))) &&
				`${t.title} ${t.alias}`.toLowerCase().includes(search.toLowerCase()),
		) ?? [];
	return (
		<div className={styles.shell} data-swarm-spaces="" data-panel={panel}>
			<div className={styles.bar}>
				<button data-swarm-list="" type="button" onClick={() => setPanel(panel === "spaces" ? "" : "spaces")}>
					Spaces
				</button>
				<b>{space?.policy.name ?? "Swarm"}</b>
				<small>
					{active(board).length}/{LIMIT} slots
				</small>
				{space && (
					<button
						data-swarm-threads=""
						type="button"
						onClick={() => setPanel(panel === "threads" ? "" : "threads")}
					>
						Threads · {space.threads.length - 1}
					</button>
				)}
			</div>
			<div className={styles.body}>
				<div className={styles.left}>
					<button type="button" data-new-space="" onClick={() => go("new")}>
						＋ New Swarm
					</button>
					{["Open", "Archived"].map((group) => (
						<section key={group}>
							<h4>{group}</h4>
							{board.spaces
								.filter((s) => s.archived === (group === "Archived"))
								.map((s) => (
									<button
										type="button"
										key={s.key}
										data-space-key={s.key}
										aria-pressed={s === space}
										onClick={() => go("space", s.key)}
									>
										{s.policy.name}
										<small>{s.threads.length - 1} threads</small>
									</button>
								))}
						</section>
					))}
					<button type="button" onClick={() => go("classic")}>
						Classic Swarm →
					</button>
				</div>
				<div className={styles.center}>
					<ErrorLine text={action.error ?? controls.error ?? round.error} />
					{piece[0] === "new" ? (
						<EffortBoundary>
							<Setup
								busy={action.pending}
								pi={pi}
								save={(policy) =>
									void action
										.run((ctx) => mine.plain.create(policy, ctx))
										.then((r) => {
											if (r.kind === "done") go("space", r.value.key);
										})
								}
							/>
						</EffortBoundary>
					) : space && current ? (
						<>
							<div className={styles.bar}>
								{current !== lead && (
									<button type="button" onClick={() => go("space", space.key)}>
										← Lead
									</button>
								)}
								<b>
									{current.role} · @{current.alias}
								</b>
								<small>
									{current === lead &&
									space.policy.profiles.some((p) => p.role === "lead" && p.levels.length > 1)
										? "Adaptive"
										: current.level}{" "}
									· {current.kind}
								</small>
							</div>
							<div className={styles.chat} key={current.key}>
								<Conversation t={current} />
							</div>
						</>
					) : (
						<div className={styles.welcome}>
							<h2>Swarm spaces</h2>
							<p>Keep the Lead conversation and independent worker threads together.</p>
							<button type="button" onClick={() => go("new")}>
								＋ New Swarm
							</button>{" "}
							<button type="button" onClick={() => go("classic")}>
								Classic Swarm
							</button>
						</div>
					)}
				</div>
				{space && (
					<div className={styles.right} key={space.key}>
						<button type="button" onClick={() => go("space", space.key)}>
							Lead · {lead?.alias}
						</button>
						<p>{space.policy.goal}</p>
						{space.former?.map((t) => (
							<button type="button" key={t.key} onClick={() => go("space", space.key, t.key)}>
								Previous Lead · @{t.alias}
							</button>
						))}
						{space.boxes?.map((b) => (
							<small key={b.thing}>
								{b.dedicated ? "Dedicated" : "Shared"} · {b.label} · {b.cloud}
							</small>
						))}
						{!space.archived && lead && (
							<EffortBoundary>
								<Manage
									key={lead.key}
									space={space}
									busy={controls.pending}
									authorize={(scope) =>
										void controls.run((ctx) =>
											mine.plain.authorize({ space: space.key, lead: lead.key, scope }, ctx),
										)
									}
									replace={(profile) =>
										void controls
											.run((ctx) =>
												mine.plain.replaceLead({ space: space.key, lead: lead.key, profile }, ctx),
											)
											.then((r) => {
												if (r.kind === "done") go("space", space.key);
											})
									}
									revoke={() => void controls.overlap((ctx) => mine.plain.revoke({ space: space.key }, ctx))}
									recover={() => void controls.run((ctx) => mine.plain.recover({ space: space.key }, ctx))}
								/>
							</EffortBoundary>
						)}
						{!space.archived && (
							<details>
								<summary>Run team objective</summary>
								<form
									className={styles.task}
									onSubmit={(e) => {
										e.preventDefault();
										const el = e.currentTarget;
										const data = new FormData(el);
										void round
											.run((ctx) =>
												mine.plain.round(
													{
														space: space.key,
														objective: String(data.get("objective") ?? ""),
														...(permit ? { grant: permit.id, development: data.has("development") } : {}),
														max: Number(data.get("max")),
													},
													ctx,
												),
											)
											.then((r) => {
												if (r.kind === "done") el.reset();
											});
									}}
								>
									<textarea
										required
										name="objective"
										maxLength={8000}
										placeholder="One objective for the Lead"
									/>
									{permit?.scope.vm && (
										<label key={permit.id}>
											<input type="checkbox" name="development" /> Implement and test in InstaBox
										</label>
									)}
									<label>
										Maximum assignments
										<select name="max" defaultValue={Math.min(3, space.policy.limit)}>
											{Array.from({ length: space.policy.limit }, (_, i) => i + 1).map((n) => (
												<option key={n}>{n}</option>
											))}
										</select>
									</label>
									<small>
										Adaptive Leads can change effort between turns. The Lead assigns roles and effort. Goal
										and objective go to selected profiles; results return to the Lead. Only implementation and
										regression workers run in VMs when enabled. Normal tool permissions apply.
									</small>
									<details>
										<summary>Approved profiles</summary>
										{space.policy.profiles.map((p) => (
											<small key={p.alias}>
												{p.role} · {p.alias} · {p.model} · {p.provider} · {p.levels.join(" / ")}
											</small>
										))}
										<small>{space.policy.folder}</small>
									</details>
									<button
										type="submit"
										disabled={round.pending || space.last?.status === "running" || permit?.remaining === 0}
									>
										{round.pending
											? "Coordinating…"
											: permit
												? "Run within policy"
												: "Authorize one analysis round"}
									</button>
									<button
										type="button"
										onClick={() =>
											void controls.run((ctx) => mine.plain.cancelRound({ space: space.key }, ctx))
										}
									>
										Stop round
									</button>
								</form>
							</details>
						)}

						{!space.archived && (
							<details>
								<summary>＋ Assign a worker</summary>
								<form
									className={styles.task}
									onSubmit={(e) => {
										e.preventDefault();
										const el = e.currentTarget;
										const data = new FormData(el);
										const get = (key: string) => String(data.get(key) ?? "");
										const [role, alias] = get("profile").split(":");
										void action
											.run((ctx) =>
												mine.plain.dispatch(
													{
														space: space.key,
														alias: alias ?? "",
														role: role === "review" ? "review" : "build",
														title: get("title"),
														text: get("text"),
														complex: data.has("complex"),
													},
													ctx,
												),
											)
											.then((r) => {
												if (r.kind === "done") el.reset();
											});
									}}
								>
									<input name="title" placeholder="Thread name" required maxLength={100} />
									<select name="profile" aria-label="Worker profile">
										<option value="build">Balanced · execution</option>
										<option value="review">Balanced · review</option>
										{space.policy.profiles
											.filter((p) => p.role !== "lead")
											.map((p) => (
												<option key={p.alias} value={`${p.role}:${p.alias}`}>
													{p.role} · @{p.alias}
												</option>
											))}
									</select>
									<textarea required name="text" placeholder="First message" maxLength={32000} />
									<label>
										<input type="checkbox" name="complex" /> Complex · escalate effort
									</label>
									<small>
										Runs directly in Pi scratch or ACP host folder. No VM. Standard permissions apply.
									</small>
									<button type="submit" disabled={action.pending}>
										{action.pending ? "Starting…" : "Start and send"}
									</button>
								</form>
							</details>
						)}
						<h4>
							Threads · {space.threads.filter(occupying).length}/{space.policy.limit} slots
						</h4>
						{(() => {
							const workers = space.threads.filter((t) => t.role !== "lead" && !t.archived);
							if (workers.length === 0) return null;
							const done = workers.filter((t) => !occupying(t));
							const worktrees = workers.filter((t) => t.worktree);
							return (
								<details data-swarm-review-summary="">
									<summary>
										Worker review ({done.length}/{workers.length} finished
										{worktrees.length
											? ` · ${worktrees.length} worktree${worktrees.length > 1 ? "s" : ""}`
											: ""}
										)
									</summary>
									<div className={styles.task}>
										{workers.map((t) => (
											<button key={t.key} type="button" onClick={() => go("space", space.key, t.key)}>
												<strong>{t.title}</strong>
												<small>
													{t.role} · @{t.alias} · {t.phase}
													{t.worktree ? ` · ${t.worktree}` : ""}
												</small>
											</button>
										))}
									</div>
								</details>
							);
						})()}
						<button
							type="button"
							disabled={controls.pending}
							onClick={() => void controls.run((ctx) => mine.plain.refresh({}, ctx))}
						>
							Refresh slots
						</button>
						<select aria-label="Thread status" value={tab} onChange={(e) => setTab(e.currentTarget.value)}>
							<option value="open">Open</option>
							<option value="active">In progress</option>
							<option value="archived">Archived</option>
						</select>
						<input
							type="search"
							placeholder="Find threads"
							value={search}
							onChange={(e) => setSearch(e.currentTarget.value)}
						/>
						{visible.slice(0, page * 25).map((t) => (
							<section key={t.key}>
								<button
									type="button"
									aria-pressed={current === t}
									onClick={() => go("space", space.key, t.key)}
								>
									{t.title}
									<small>
										{t.alias} · {t.level} · {t.phase}
										{t.worktree && ` · ${t.worktree}`}
									</small>
								</button>
								{occupying(t) ? (
									<button
										type="button"
										disabled={!t.target || controls.pending}
										onClick={() =>
											void controls.run((ctx) => mine.plain.stop({ space: space.key, thread: t.key }, ctx))
										}
									>
										Stop
									</button>
								) : (
									<button
										type="button"
										disabled={controls.pending}
										onClick={() =>
											void controls.run((ctx) =>
												mine.plain.archive({ space: space.key, thread: t.key, archived: !t.archived }, ctx),
											)
										}
									>
										{t.archived ? "Restore" : "Archive"}
									</button>
								)}
							</section>
						))}
						{page * 25 < visible.length && (
							<button type="button" onClick={() => setPage(page + 1)}>
								Load more
							</button>
						)}
						<hr />
						<button
							type="button"
							disabled={controls.pending}
							onClick={() =>
								void controls.run((ctx) =>
									mine.plain.archive({ space: space.key, thread: "", archived: !space.archived }, ctx),
								)
							}
						>
							{space.archived ? "Restore" : "Archive"} space
						</button>
					</div>
				)}
			</div>
		</div>
	);
}
