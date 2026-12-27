// Unified Projects hub & 5-tab Project Workspace UI (Threads, General, Memory, Environment, Usage).
// Projects live on `This device` (`<parent>/<slug>`) with deterministic zero-LLM multi-repo GitHub cloning;
// Local Pi, Local ACP, or InstaBox VM execution is chosen per thread.

import {
	defineFacet,
	PI_WORKSPACE,
	type SessionId,
	sessionOf,
	type ThingId,
	Translations,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	appView,
	CloudSyncIcon,
	ComputerIcon,
	ErrorLine,
	FolderIcon,
	KeepIcon,
	LayersIcon,
	MonitoringIcon,
	SettingsIcon,
	SmartToyIcon,
	useAction,
	useHeld,
	useRolePlaces,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { AcpSessionKind } from "../acp/contract.ts";
import { type AscendViewProps, AscendViews } from "../ascend/contract.web.ts";
import { InstaboxMachineKind } from "../fleet-instabox/contract.ts";
import { Repositories } from "../github/contract.ts";
import { useAcpProviders } from "../shared/acp-providers.tsx";
import { BrowsableFolderInput } from "../shared/folder-picker.tsx";
import { usePi, useSessions } from "../shared/sessions/sessions.ts";
import { type Report, StatsHistory } from "../stats/contract.ts";
import {
	defaultProjectConfig,
	messages,
	type ProjectConfig,
	type ProjectRepo,
	ProjectsApp,
	ProjectsService,
	type RepoActionResult,
	type RepoSyncPlan,
} from "./contract.ts";
import s from "./projects.module.css";

const SERVICE_READ = ["revision", "defaultParentDir", "configs"] as const;
const NO_READ = [] as const;
const ANY_PLACE = { containers: true } as const;
const REPO_READ = ["snapshot"] as const;
const STATS_READ = ["revision"] as const;
const PARENT_DIR_KEY = "piroam:projects:parentDir";

const ICON_OPTIONS = [
	{ id: "folder", label: "Folder" },
	{ id: "wrench", label: "Wrench" },
	{ id: "rocket", label: "Rocket" },
	{ id: "layers", label: "Stack" },
	{ id: "terminal", label: "Terminal" },
	{ id: "cloud", label: "Cloud" },
	{ id: "cpu", label: "Compute" },
	{ id: "shield", label: "Security" },
] as const;

type ProjectIconId = (typeof ICON_OPTIONS)[number]["id"];

function normalizeIconId(raw: string): ProjectIconId {
	if (ICON_OPTIONS.some((o) => o.id === raw)) return raw as ProjectIconId;
	if (raw.includes("🔧")) return "wrench";
	if (raw.includes("🚀")) return "rocket";
	if (raw.includes("📦")) return "layers";
	if (raw.includes("⚡") || raw.includes("🧠")) return "cpu";
	if (raw.includes("🛡")) return "shield";
	if (raw.includes("🌐")) return "cloud";
	return "folder";
}

function ProjectIcon({ id, size = 18 }: { readonly id: string; readonly size?: number }) {
	const key = normalizeIconId(id);
	const common = {
		width: size,
		height: size,
		viewBox: "0 0 24 24",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: 1.85,
		strokeLinecap: "round" as const,
		strokeLinejoin: "round" as const,
	};
	switch (key) {
		case "wrench":
			return (
				<svg aria-hidden="true" {...common}>
					<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
				</svg>
			);
		case "rocket":
			return (
				<svg aria-hidden="true" {...common}>
					<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z" />
					<path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z" />
					<path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0" />
					<path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5" />
				</svg>
			);
		case "layers":
			return (
				<svg aria-hidden="true" {...common}>
					<polygon points="12 2 2 7 12 12 22 7 12 2" />
					<polyline points="2 17 12 22 22 17" />
					<polyline points="2 12 12 17 22 12" />
				</svg>
			);
		case "terminal":
			return (
				<svg aria-hidden="true" {...common}>
					<polyline points="4 17 10 11 4 5" />
					<line x1="12" x2="20" y1="19" y2="19" />
				</svg>
			);
		case "cloud":
			return (
				<svg aria-hidden="true" {...common}>
					<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
				</svg>
			);
		case "cpu":
			return (
				<svg aria-hidden="true" {...common}>
					<rect height="16" rx="2" width="16" x="4" y="4" />
					<rect height="6" rx="1" width="6" x="9" y="9" />
					<path d="M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2" />
				</svg>
			);
		case "shield":
			return (
				<svg aria-hidden="true" {...common}>
					<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" />
				</svg>
			);
		default:
			return (
				<svg aria-hidden="true" {...common}>
					<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
				</svg>
			);
	}
}

function slugPreview(name: string): string {
	const slug = name
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 64);
	return slug || "project";
}

function joinPreviewPath(parent: string, slug: string): string {
	const base = parent.trim().replace(/\/+$/, "");
	return base ? `${base}/${slug}` : slug;
}

type ProjectsPlain = Extract<
	ReturnType<typeof useHeld<typeof ProjectsService, typeof SERVICE_READ>>,
	{ kind: "ready" }
>["held"]["plain"];

type SettingsTab = "threads" | "general" | "memory" | "environment" | "usage";
type ThreadLaunchTarget = "local-pi" | "local-acp" | "instabox";

type ProjectItem = {
	readonly workspace: WorkspaceId;
	readonly name: string;
	readonly config: ProjectConfig;
	readonly threadCount: number;
};

function fmtTokens(n: number): string {
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
	if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
	return String(n);
}

function fmtShortDate(ms: number): string {
	return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function ProjectsHub({ openSession, openAcp }: Partial<AscendViewProps>) {
	const pi = usePi();
	const places = useRolePlaces(pi, ANY_PLACE);
	const sessions = useSessions(pi);
	const svcHold = useHeld(ProjectsService, {}, SERVICE_READ);
	const svc = svcHold.kind === "ready" ? svcHold.held : undefined;
	const action = useAction();

	const [search, setSearch] = useState("");
	const [sort, setSort] = useState<"recent" | "name">("recent");
	const [selectedWs, setSelectedWs] = useState<WorkspaceId | null>(null);
	const [creating, setCreating] = useState(false);
	const [lastProvision, setLastProvision] = useState<readonly RepoActionResult[]>([]);

	const configsByWs = useMemo(() => {
		const map = new Map<WorkspaceId, ProjectConfig>();
		if (svc) {
			for (const cfg of svc.data.configs) map.set(cfg.workspace, cfg);
		}
		return map;
	}, [svc]);

	const projects = useMemo((): ProjectItem[] => {
		if (places.kind !== "ready") return [];
		const counts = new Map<WorkspaceId, number>();
		for (const row of sessions.rows) {
			counts.set(row.project, (counts.get(row.project) ?? 0) + 1);
		}
		return places.rows
			.filter((row) => row.workspace !== pi && row.kind === Project.name)
			.map((row) => {
				const name = row.path.at(-1)?.name ?? "Project";
				const config = configsByWs.get(row.workspace) ?? defaultProjectConfig(row.workspace);
				return {
					workspace: row.workspace,
					name,
					config,
					threadCount: counts.get(row.workspace) ?? 0,
				};
			});
	}, [places, pi, sessions.rows, configsByWs]);

	const filtered = useMemo(() => {
		const needle = search.trim().toLowerCase();
		return projects
			.filter(
				(p) =>
					!needle ||
					p.name.toLowerCase().includes(needle) ||
					p.config.goal.toLowerCase().includes(needle) ||
					(p.config.folder ?? "").toLowerCase().includes(needle) ||
					p.config.repos.some((r) => r.fullName.toLowerCase().includes(needle)),
			)
			.sort((a, b) => {
				if (a.config.pinned !== b.config.pinned) return a.config.pinned ? -1 : 1;
				if (sort === "name") return a.name.localeCompare(b.name);
				return b.config.updatedAt - a.config.updatedAt || a.name.localeCompare(b.name);
			});
	}, [projects, search, sort]);

	const activeProject = selectedWs ? projects.find((p) => p.workspace === selectedWs) : undefined;

	const togglePin = async (item: ProjectItem) => {
		if (!svc) return;
		await action.run((ctx) => svc.plain.upsert({ ...item.config, pinned: !item.config.pinned }, ctx));
	};

	if (activeProject && svc) {
		return (
			<div className={s.wrap} data-projects-detail={activeProject.workspace}>
				<ProjectDetailView
					initialRepoResults={lastProvision}
					item={activeProject}
					onBack={() => {
						setSelectedWs(null);
						setLastProvision([]);
					}}
					openAcp={openAcp}
					openSession={openSession}
					pi={pi}
					sessions={sessions.rows.filter((r) => r.project === activeProject.workspace)}
					svc={svc.plain}
				/>
			</div>
		);
	}

	return (
		<div className={s.wrap} data-projects-hub="">
			<div className={s.hub}>
				<div className={s.hubHeader}>
					<h1>Projects</h1>
					<div className={s.hubControls}>
						<input
							aria-label="Search projects"
							className={s.searchInput}
							onChange={(e) => setSearch(e.currentTarget.value)}
							placeholder="Search projects, folders, or repos…"
							type="search"
							value={search}
						/>
						<select
							aria-label="Sort projects"
							className={s.select}
							onChange={(e) => setSort(e.currentTarget.value as "recent" | "name")}
							value={sort}
						>
							<option value="recent">Recent</option>
							<option value="name">Name</option>
						</select>
						<button className={s.primaryBtn} data-projects-new="" onClick={() => setCreating(true)} type="button">
							<AddIcon /> New project
						</button>
					</div>
				</div>

				{svcHold.kind === "failed" ? <ErrorLine text={svcHold.error} /> : null}
				<ErrorLine text={action.error} />

				{filtered.length === 0 ? (
					<div className={s.panelCard}>
						<h2 className={s.sectionTitle}>No projects yet</h2>
						<p className={s.sectionSub}>
							Create a Project in any parent folder on This device, auto-clone one or more GitHub repositories
							into it, and choose Local Pi, Local ACP, or an InstaBox VM on each thread.
						</p>
						<div>
							<button className={s.primaryBtn} onClick={() => setCreating(true)} type="button">
								<AddIcon /> Create your first project
							</button>
						</div>
					</div>
				) : (
					<div className={s.grid}>
						{filtered.map((item) => {
							const localPath = item.config.folder || item.config.localFolders[0] || "";
							return (
								<div className={s.card} data-project-card={item.workspace} key={item.workspace}>
									<div className={s.cardTop}>
										<button
											className={s.cardLinkBtn}
											onClick={() => {
												setLastProvision([]);
												setSelectedWs(item.workspace);
											}}
											type="button"
										>
											<span className={s.iconBadge}>
												<ProjectIcon id={item.config.icon} size={18} />
											</span>
											<div className={s.cardTitleWrap}>
												<div className={s.cardTitle}>{item.name}</div>
												<div className={s.cardSub}>
													Updated {fmtShortDate(item.config.updatedAt)} · {item.threadCount} thread
													{item.threadCount === 1 ? "" : "s"}
												</div>
											</div>
										</button>
										<button
											aria-label={item.config.pinned ? "Unpin project" : "Pin project"}
											className={s.pinBtn}
											data-pinned={item.config.pinned ? "true" : "false"}
											onClick={() => void togglePin(item)}
											type="button"
										>
											<KeepIcon />
										</button>
									</div>
									{item.config.goal ? <p className={s.cardGoal}>{item.config.goal}</p> : null}
									{localPath ? <div className={`${s.cardSub} ${s.mono}`}>{localPath}</div> : null}
									<div className={s.pills}>
										<span className={`${s.pill} ${s.pillAccent}`}>This device</span>
										{item.config.repos.length > 0 ? (
											<span className={s.pill}>
												{item.config.repos.length} repo{item.config.repos.length === 1 ? "" : "s"}
											</span>
										) : null}
										{item.config.instaboxMachineId ? <span className={s.pill}>InstaBox ready</span> : null}
									</div>
								</div>
							);
						})}
					</div>
				)}
			</div>

			{creating && svc && pi !== PI_WORKSPACE ? (
				<NewProjectModal
					defaultParentDir={svc.data.defaultParentDir}
					onClose={() => setCreating(false)}
					onCreated={(ws, results) => {
						setCreating(false);
						setLastProvision(results);
						setSelectedWs(ws);
					}}
					pi={pi}
					svc={svc.plain}
				/>
			) : null}
		</div>
	);
}

function NewProjectModal({
	pi,
	svc,
	defaultParentDir,
	onClose,
	onCreated,
}: {
	readonly pi: WorkspaceId;
	readonly svc: ProjectsPlain;
	readonly defaultParentDir: string;
	readonly onClose: () => void;
	readonly onCreated: (workspace: WorkspaceId, results: readonly RepoActionResult[]) => void;
}) {
	const root = useWorkspace(pi, NO_READ);
	const make = root.kind === "ready" ? root.held.can.make : undefined;
	const ghHold = useHeld(Repositories, {}, REPO_READ);
	const ghRepos = ghHold.kind === "ready" ? ghHold.held.data.snapshot.repos : [];
	const action = useAction();

	const [name, setName] = useState("");
	const [icon, setIcon] = useState<ProjectIconId>("folder");
	const [parentDir, setParentDir] = useState(() => {
		try {
			return window.localStorage.getItem(PARENT_DIR_KEY) || defaultParentDir || "~/projects";
		} catch {
			return defaultParentDir || "~/projects";
		}
	});
	const [goal, setGoal] = useState("");
	const [repoInput, setRepoInput] = useState("");
	const [branchInput, setBranchInput] = useState("");
	const [repos, setRepos] = useState<ProjectRepo[]>([]);
	const parentId = useId();

	const targetFolderPreview = joinPreviewPath(parentDir || defaultParentDir, slugPreview(name));

	const addRepo = (rawFull: string) => {
		const clean = rawFull
			.trim()
			.replace(/^https?:\/\/github\.com\//i, "")
			.replace(/\.git$/i, "");
		if (!clean.includes("/") || repos.some((r) => r.fullName === clean)) return;
		const subdir = clean.split("/").pop() || "repo";
		setRepos([...repos, { fullName: clean, branch: branchInput.trim(), subdir }]);
		setRepoInput("");
		setBranchInput("");
	};

	const submit = async () => {
		if (!make || !name.trim() || !parentDir.trim()) return;
		const trimmedParent = parentDir.trim();
		try {
			window.localStorage.setItem(PARENT_DIR_KEY, trimmedParent);
		} catch {
			// Ignore storage failures.
		}

		// 1. Deterministically create `<parent>/<slug>` and clone all selected GitHub repos on This device.
		const provisioned = await action.run((ctx) =>
			svc.provisionLocalProject({ parentDir: trimmedParent, name: name.trim(), repos }, ctx),
		);
		if (provisioned.kind !== "done") return;

		// 2. Register the real Pi Roam `Project` workspace pointing at `<parent>/<slug>`.
		const made = await action.run((ctx) =>
			make.makeWorkspace(
				{ kind: Project.name, name: name.trim(), input: { folder: provisioned.value.folder } },
				ctx,
			),
		);
		if (made.kind !== "done") return;

		const ws = made.value.workspace;
		const cfg: ProjectConfig = {
			...defaultProjectConfig(ws),
			icon,
			goal: goal.trim(),
			envMode: "local",
			folder: provisioned.value.folder,
			defaultExecution: "local",
			localFolders: [provisioned.value.folder],
			repos,
		};
		await action.run((ctx) => svc.upsert(cfg, ctx));
		onCreated(ws, provisioned.value.results);
	};

	return (
		<div className={s.modalBackdrop} data-projects-modal="" role="dialog" aria-modal="true" aria-label="New project">
			<form
				className={s.modal}
				onSubmit={(e) => {
					e.preventDefault();
					void submit();
				}}
			>
				<div className={s.modalHead}>
					<h2>New project</h2>
					<button aria-label="Close" className={s.ghostBtn} onClick={onClose} type="button">
						✕
					</button>
				</div>

				<div className={s.fieldCol}>
					<label className={s.fieldLabel} htmlFor="new-proj-name">
						Project name
					</label>
					<input
						className={s.input}
						id="new-proj-name"
						onChange={(e) => setName(e.currentTarget.value)}
						placeholder="Server Fleet"
						required
						value={name}
					/>
					<div className={s.iconGrid}>
						{ICON_OPTIONS.map((opt) => (
							<button
								aria-label={opt.label}
								aria-pressed={icon === opt.id}
								className={s.iconChoice}
								data-selected={icon === opt.id ? "true" : "false"}
								key={opt.id}
								onClick={() => setIcon(opt.id)}
								title={opt.label}
								type="button"
							>
								<ProjectIcon id={opt.id} size={16} />
							</button>
						))}
					</div>
				</div>

				<div className={s.fieldCol}>
					<label className={s.fieldLabel} htmlFor={parentId}>
						Parent directory on This device
					</label>
					<BrowsableFolderInput
						className={s.input}
						id={parentId}
						onChange={setParentDir}
						placeholder={defaultParentDir || "~/projects"}
						value={parentDir}
						workspace={pi}
					/>
					<div className={s.pathPreview}>
						Creates folder: <span className={s.mono}>{targetFolderPreview}</span>
					</div>
				</div>

				<div className={s.fieldCol}>
					<span className={s.fieldLabel}>
						GitHub repositories to clone <span className={s.cardSub}>(cloned into this folder)</span>
					</span>
					<div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
						<input
							aria-label="GitHub repository"
							className={s.input}
							list="proj-new-gh-repos"
							onChange={(e) => setRepoInput(e.currentTarget.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter") {
									e.preventDefault();
									addRepo(repoInput);
								}
							}}
							placeholder="owner/repo (e.g. thelaggingway/server-fleet)"
							style={{ flex: "2 1 200px" }}
							value={repoInput}
						/>
						<datalist id="proj-new-gh-repos">
							{ghRepos.map((r) => (
								<option key={r.id} value={r.name} />
							))}
						</datalist>
						<input
							aria-label="Branch (optional)"
							className={s.input}
							onChange={(e) => setBranchInput(e.currentTarget.value)}
							placeholder="branch"
							style={{ flex: "1 1 90px" }}
							value={branchInput}
						/>
						<button className={s.secondaryBtn} onClick={() => addRepo(repoInput)} type="button">
							+ Add
						</button>
					</div>
					{repos.length > 0 ? (
						<div className={s.repoList}>
							{repos.map((r) => (
								<div className={s.repoChipRow} key={r.fullName}>
									<div style={{ minWidth: 0 }}>
										<span className={s.mono}>{r.fullName}</span>
										{r.branch ? <span className={s.cardSub}> · {r.branch}</span> : null}
										<div className={`${s.cardSub} ${s.mono}`}>
											→ {targetFolderPreview}/{r.subdir}
										</div>
									</div>
									<button
										aria-label={`Remove ${r.fullName}`}
										className={s.ghostBtn}
										onClick={() => setRepos(repos.filter((x) => x.fullName !== r.fullName))}
										type="button"
									>
										✕
									</button>
								</div>
							))}
						</div>
					) : null}
				</div>

				<div className={s.fieldCol}>
					<label className={s.fieldLabel} htmlFor="new-proj-goal">
						What do you want to work on? <span className={s.cardSub}>(optional)</span>
					</label>
					<textarea
						className={s.textarea}
						id="new-proj-goal"
						onChange={(e) => setGoal(e.currentTarget.value)}
						placeholder="Multi-repo setup, bug fixes, and automated verification…"
						rows={2}
						value={goal}
					/>
				</div>

				<ErrorLine text={action.error} />

				<div className={s.modalFoot}>
					<button className={s.secondaryBtn} onClick={onClose} type="button">
						Cancel
					</button>
					<button
						className={s.primaryBtn}
						disabled={!name.trim() || !parentDir.trim() || action.pending}
						type="submit"
					>
						{action.pending
							? repos.length > 0
								? "Creating & cloning…"
								: "Creating…"
							: repos.length > 0
								? `Create & clone ${repos.length} repo${repos.length === 1 ? "" : "s"}`
								: "Create project"}
					</button>
				</div>
			</form>
		</div>
	);
}

function ProjectDetailView({
	pi,
	item,
	sessions,
	svc,
	initialRepoResults,
	onBack,
	openSession,
	openAcp,
}: {
	readonly pi: WorkspaceId;
	readonly item: ProjectItem;
	readonly sessions: readonly { readonly id: SessionId; readonly name: string; readonly at: number }[];
	readonly svc: ProjectsPlain;
	readonly initialRepoResults: readonly RepoActionResult[];
	readonly onBack: () => void;
	readonly openSession?: (session: SessionId) => void;
	readonly openAcp?: (thing: ThingId, workspace: WorkspaceId) => void;
}) {
	const [tab, setTab] = useState<SettingsTab>("threads");
	const [draft, setDraft] = useState<ProjectConfig>(item.config);
	const [savedNote, setSavedNote] = useState("");
	const [newRepo, setNewRepo] = useState("");
	const [newBranch, setNewBranch] = useState("");
	const [quickNote, setQuickNote] = useState("");
	const [repoResults, setRepoResults] = useState<readonly RepoActionResult[]>(initialRepoResults);
	const [syncPlan, setSyncPlan] = useState<RepoSyncPlan | null>(null);
	const [usageReport, setUsageReport] = useState<Report | null>(null);

	// Per-thread launcher state
	const [launchTarget, setLaunchTarget] = useState<ThreadLaunchTarget>(
		item.config.defaultExecution === "instabox" ? "instabox" : "local-pi",
	);
	const [threadPrompt, setThreadPrompt] = useState("");
	const [pendingSeed, setPendingSeed] = useState<{ readonly session: SessionId; readonly text: string } | null>(null);
	const [selectedAcpProvider, setSelectedAcpProvider] = useState("");
	const [selectedBoxId, setSelectedBoxId] = useState(item.config.instaboxMachineId || "");

	const offered = useSessionModels(pi, "new");
	const acp = useAcpProviders(pi);
	const boxes = useThings(pi, { kind: InstaboxMachineKind });
	const thisDevices = useThings(pi, { kind: ThisDevice });
	const rootAcpSessions = useThings(pi, { kind: AcpSessionKind });
	const projectAcpSessions = useThings(item.workspace, { kind: AcpSessionKind });
	const ghHold = useHeld(Repositories, {}, REPO_READ);
	const statsHold = useHeld(StatsHistory, {}, STATS_READ);
	const rootWs = useWorkspace(pi, NO_READ);
	const projectWs = useWorkspace(item.workspace, NO_READ);
	const action = useAction();
	const projectFolderId = useId();

	useEffect(() => {
		setDraft(item.config);
		setSelectedBoxId(item.config.instaboxMachineId || "");
	}, [item.config]);

	useEffect(() => {
		if (!selectedAcpProvider && acp.providers[0]) {
			setSelectedAcpProvider(acp.providers[0].providerId);
		}
	}, [acp.providers, selectedAcpProvider]);

	useEffect(() => {
		if (tab !== "usage" || statsHold.kind !== "ready") return;
		const now = Date.now();
		void action
			.run((ctx) =>
				statsHold.held.plain.report(
					{
						since: (now - 30 * 24 * 60 * 60 * 1000) as never,
						bucket: "day",
						offsetMinutes: new Date().getTimezoneOffset(),
					},
					ctx,
				),
			)
			.then((res) => {
				if (res.kind === "done") setUsageReport(res.value);
			});
	}, [tab, statsHold, action]);

	const projectFolder = (draft.folder || draft.localFolders[0] || "").trim();
	const thisDeviceId =
		thisDevices.kind === "ready" ? (thisDevices.rows[0]?.thing as MachineId | undefined) : undefined;
	const boxRows = boxes.kind === "ready" ? boxes.rows : [];
	const effectiveBoxId = selectedBoxId || boxRows[0]?.thing || "";

	const nativeModels = useMemo(() => {
		if (offered.kind !== "ready") return [];
		const out: { value: string; label: string }[] = [];
		for (const p of offered.rows) {
			for (const m of p.models) {
				out.push({ value: `${p.name} · ${m.model}`, label: `${p.name} · ${m.model}` });
			}
		}
		return out;
	}, [offered]);

	const acpOptions = useMemo(() => {
		const out: { value: string; label: string }[] = [];
		for (const p of acp.providers) {
			for (const m of p.models) {
				out.push({ value: `ACP · ${p.name} · ${m.name || m.id}`, label: `ACP · ${p.name} · ${m.name || m.id}` });
			}
			if (p.models.length === 0) {
				out.push({ value: `ACP · ${p.name}`, label: `ACP · ${p.name}` });
			}
		}
		return out;
	}, [acp.providers]);

	const save = async (next: ProjectConfig = draft) => {
		setSavedNote("");
		const res = await action.run((ctx) => svc.upsert(next, ctx));
		if (res.kind === "done") {
			setDraft(res.value);
			setSavedNote("Saved");
		}
	};

	const launchThread = async () => {
		if (projectWs.kind !== "ready") return;
		const title = threadPrompt.trim().slice(0, 80) || `${item.name} thread`;

		if (launchTarget === "local-acp") {
			const providerId = selectedAcpProvider || acp.providers[0]?.providerId;
			if (!providerId || !projectWs.held.can.make) return;
			const made = await action.run((ctx) =>
				projectWs.held.can.make!.makeThing(
					{
						kind: AcpSessionKind.name,
						name: title,
						input: {
							providerId: providerId as ThingId,
							folder: projectFolder || "~",
						},
					},
					ctx,
				),
			);
			if (made.kind === "done") {
				setThreadPrompt("");
				openAcp?.(made.value.thing, item.workspace);
			}
			return;
		}

		if (!projectWs.held.can.make) return;
		const machine = launchTarget === "instabox" ? (effectiveBoxId as MachineId) : thisDeviceId;
		if (!machine) return;
		const folder =
			launchTarget === "instabox" ? draft.instaboxWorkspaceRoot.trim() || "/data/workspace" : projectFolder || "~";

		const made = await action.run((ctx) =>
			projectWs.held.can.make!.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					name: title,
					input: {
						shared: false,
						location: { machine, folder },
					},
				},
				ctx,
			),
		);
		if (made.kind !== "done") return;
		const sid = sessionOf(made.value.workspace);

		if (threadPrompt.trim()) {
			setPendingSeed({ session: sid, text: threadPrompt.trim() });
			setThreadPrompt("");
			return;
		}
		setThreadPrompt("");
		openSession?.(sid);
	};

	const addAndCloneRepo = async () => {
		const clean = newRepo
			.trim()
			.replace(/^https?:\/\/github\.com\//i, "")
			.replace(/\.git$/i, "");
		if (!clean.includes("/")) return;
		const subdir = clean.split("/").pop() || "repo";
		const res = await action.run((ctx) =>
			svc.addAndCloneRepo(
				{
					workspace: item.workspace,
					repo: { fullName: clean, branch: newBranch.trim(), subdir },
				},
				ctx,
			),
		);
		if (res.kind === "done") {
			setDraft(res.value.config);
			setRepoResults((prev) => [res.value.result, ...prev.filter((r) => r.fullName !== clean)]);
			setNewRepo("");
			setNewBranch("");
		}
	};

	const syncLocalRepos = async () => {
		const res = await action.run((ctx) => svc.syncLocalRepos({ workspace: item.workspace }, ctx));
		if (res.kind === "done") {
			setRepoResults(res.value.results);
		}
	};

	const addQuickNote = async () => {
		const trimmed = quickNote.trim();
		if (!trimmed) return;
		const title = trimmed.slice(0, 60);
		const res = await action.run((ctx) =>
			svc.addMemoryNote({ workspace: item.workspace, title, body: trimmed }, ctx),
		);
		if (res.kind === "done") {
			setDraft(res.value);
			setQuickNote("");
		}
	};

	const removeMemoryNote = async (id: string) => {
		const res = await action.run((ctx) => svc.deleteMemoryNote({ workspace: item.workspace, id }, ctx));
		if (res.kind === "done") setDraft(res.value);
	};

	const runSyncPlan = async () => {
		const res = await action.run((ctx) => svc.planRepoSync({ workspace: item.workspace }, ctx));
		if (res.kind === "done") setSyncPlan(res.value);
	};

	const archiveProject = async () => {
		if (rootWs.kind !== "ready" || !rootWs.held.can.move) return;
		const res = await action.run((ctx) =>
			rootWs.held.can.move!.archiveWorkspace({ workspace: item.workspace, archived: true }, ctx),
		);
		if (res.kind === "done") onBack();
	};

	const ghRepos = ghHold.kind === "ready" ? ghHold.held.data.snapshot.repos : [];
	const rootAcpIds = useMemo(
		() => new Set(rootAcpSessions.kind === "ready" ? rootAcpSessions.rows.map((r) => r.thing) : []),
		[rootAcpSessions],
	);
	const acpRows = useMemo(
		() =>
			projectAcpSessions.kind === "ready" ? projectAcpSessions.rows.filter((r) => !rootAcpIds.has(r.thing)) : [],
		[projectAcpSessions, rootAcpIds],
	);

	const sessionIds = useMemo(() => new Set(sessions.map((row) => row.id)), [sessions]);
	const projectSessionStats = useMemo(() => {
		if (!usageReport) return [];
		return usageReport.sessions.filter((sRow) => sessionIds.has(sRow.session));
	}, [usageReport, sessionIds]);
	const totals = useMemo(() => {
		let input = 0;
		let output = 0;
		let cacheWrite = 0;
		let cacheRead = 0;
		let cost = 0;
		for (const row of projectSessionStats) {
			input += row.input;
			output += row.output;
			cacheWrite += row.cacheWrite;
			cacheRead += row.cacheRead;
			cost += row.cost;
		}
		const sum = input + output + cacheWrite + cacheRead;
		return { input, output, cacheWrite, cacheRead, sum, cost };
	}, [projectSessionStats]);

	return (
		<div className={s.detailLayout}>
			{acp.watch}
			<aside className={s.detailNav}>
				<button className={s.ghostBtn} onClick={onBack} style={{ justifyContent: "flex-start" }} type="button">
					← Projects
				</button>
				<div className={s.detailNavHead}>
					<span className={s.iconBadgeSm}>
						<ProjectIcon id={draft.icon} size={15} />
					</span>
					<span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.name}</span>
				</div>
				{(
					[
						["threads", "Threads", LayersIcon],
						["general", "General", SettingsIcon],
						["memory", "Memory", SmartToyIcon],
						["environment", "Environment", CloudSyncIcon],
						["usage", "Usage", MonitoringIcon],
					] as const
				).map(([id, label, Icon]) => (
					<button
						aria-current={tab === id ? "page" : undefined}
						className={s.navBtn}
						data-project-tab={id}
						key={id}
						onClick={() => setTab(id)}
						type="button"
					>
						<Icon />
						<span>{label}</span>
					</button>
				))}
			</aside>

			<main className={s.detailBody}>
				{tab === "threads" && (
					<>
						<div>
							<h2 className={s.sectionTitle}>Threads</h2>
							<p className={s.sectionSub}>
								Project folder on This device:{" "}
								<span className={s.mono}>{projectFolder || "Not set — configure in Environment"}</span>. Choose
								Local Pi, Local ACP, or an InstaBox VM per thread.
							</p>
						</div>

						{repoResults.length > 0 ? (
							<div className={s.panelCard} data-project-clone-results="">
								<div className={s.fieldLabel}>Recent repository sync</div>
								{repoResults.map((r) => (
									<div className={s.listRow} key={`${r.fullName}-${r.subdir}`}>
										<div>
											<strong className={s.mono}>{r.fullName}</strong>
											<div className={s.cardSub}>{r.detail}</div>
										</div>
										<span className={`${s.pill} ${r.status === "error" ? s.pillDanger : s.pillAccent}`}>
											{r.status}
										</span>
									</div>
								))}
							</div>
						) : null}

						<div className={s.panelCard} data-project-thread-launcher="">
							<div className={s.fieldLabel}>Start a thread in {item.name}</div>
							<div className={s.modeTabs} role="radiogroup" aria-label="Thread execution target">
								<button
									aria-pressed={launchTarget === "local-pi"}
									className={s.modeTab}
									onClick={() => setLaunchTarget("local-pi")}
									type="button"
								>
									<ComputerIcon /> Local Pi (This device)
								</button>
								<button
									aria-pressed={launchTarget === "local-acp"}
									className={s.modeTab}
									onClick={() => setLaunchTarget("local-acp")}
									type="button"
								>
									<SmartToyIcon /> Local ACP (Host)
								</button>
								<button
									aria-pressed={launchTarget === "instabox"}
									className={s.modeTab}
									onClick={() => setLaunchTarget("instabox")}
									type="button"
								>
									<CloudSyncIcon /> InstaBox VM
								</button>
							</div>

							{launchTarget === "local-acp" && (
								<div className={s.fieldRow} style={{ padding: 0 }}>
									<span className={s.cardSub}>ACP provider (runs locally on host, TOS-safe)</span>
									<select
										aria-label="ACP provider"
										className={s.select}
										onChange={(e) => setSelectedAcpProvider(e.currentTarget.value)}
										value={selectedAcpProvider}
									>
										{acp.providers.length === 0 ? (
											<option value="">No ACP providers configured</option>
										) : (
											acp.providers.map((p) => (
												<option key={p.providerId} value={p.providerId}>
													{p.name}
												</option>
											))
										)}
									</select>
								</div>
							)}

							{launchTarget === "instabox" && (
								<div className={s.fieldRow} style={{ padding: 0 }}>
									<span className={s.cardSub}>
										Target InstaBox VM ({draft.instaboxWorkspaceRoot || "/data/workspace"})
									</span>
									<select
										aria-label="Target InstaBox VM"
										className={s.select}
										onChange={(e) => setSelectedBoxId(e.currentTarget.value)}
										value={effectiveBoxId}
									>
										{boxRows.length === 0 ? (
											<option value="">No Fleet VMs provisioned yet — open InstaBox Fleet</option>
										) : (
											boxRows.map((b) => (
												<option key={b.thing} value={b.thing}>
													{b.name} ({b.thing.slice(-6)})
												</option>
											))
										)}
									</select>
								</div>
							)}

							<form
								style={{ display: "flex", gap: 8, flexWrap: "wrap" }}
								onSubmit={(e) => {
									e.preventDefault();
									void launchThread();
								}}
							>
								<input
									aria-label="Initial prompt or thread title"
									className={s.input}
									onChange={(e) => setThreadPrompt(e.currentTarget.value)}
									placeholder={
										launchTarget === "local-acp"
											? "Thread title (opens ACP composer in this project folder)…"
											: "Ask a question or describe a task to start immediately…"
									}
									style={{ flex: "1 1 260px" }}
									value={threadPrompt}
								/>
								<button
									className={s.primaryBtn}
									disabled={
										action.pending ||
										(launchTarget === "local-acp" && acp.providers.length === 0) ||
										(launchTarget === "instabox" && !effectiveBoxId) ||
										(launchTarget === "local-pi" && !thisDeviceId)
									}
									type="submit"
								>
									<AddIcon />
									{launchTarget === "local-acp"
										? "Start ACP thread"
										: launchTarget === "instabox"
											? "Start InstaBox thread"
											: "Start Local Pi thread"}
								</button>
							</form>
						</div>

						<div className={s.panelCard}>
							<h3 style={{ margin: 0, fontSize: 15 }}>Project threads ({sessions.length + acpRows.length})</h3>
							{sessions.length === 0 && acpRows.length === 0 ? (
								<p className={s.sectionSub}>No threads in this project yet. Start one above.</p>
							) : (
								<>
									{acpRows.map((row) => (
										<div className={s.listRow} key={row.thing}>
											<div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
												<span className={`${s.pill} ${s.pillAccent}`}>ACP</span>
												<button
													className={s.ghostBtn}
													onClick={() => openAcp?.(row.thing, item.workspace)}
													style={{ padding: 0, color: "inherit", fontWeight: 550 }}
													type="button"
												>
													{row.name}
												</button>
											</div>
										</div>
									))}
									{sessions.map((row) => (
										<div className={s.listRow} key={row.id}>
											<button
												className={s.ghostBtn}
												onClick={() => openSession?.(row.id)}
												style={{ padding: 0, color: "inherit", fontWeight: 550 }}
												type="button"
											>
												{row.name}
											</button>
											<span className={s.cardSub}>{fmtShortDate(row.at)}</span>
										</div>
									))}
								</>
							)}
						</div>
					</>
				)}

				{tab === "general" && (
					<>
						<div>
							<h2 className={s.sectionTitle}>General</h2>
							<p className={s.sectionSub}>
								Project instructions, default Coordinator &amp; Worker models, and thread policies.
							</p>
						</div>

						<div className={s.fieldCol}>
							<span className={s.fieldLabel}>Icon &amp; Name</span>
							<div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
								<span className={s.input}>{item.name}</span>
								<div className={s.iconGrid}>
									{ICON_OPTIONS.map((opt) => (
										<button
											aria-label={opt.label}
											aria-pressed={normalizeIconId(draft.icon) === opt.id}
											className={s.iconChoice}
											data-selected={normalizeIconId(draft.icon) === opt.id ? "true" : "false"}
											key={opt.id}
											onClick={() => setDraft({ ...draft, icon: opt.id })}
											title={opt.label}
											type="button"
										>
											<ProjectIcon id={opt.id} size={16} />
										</button>
									))}
								</div>
							</div>
						</div>

						<div className={s.fieldCol}>
							<label className={s.fieldLabel} htmlFor="proj-instructions">
								Project instructions
							</label>
							<p className={s.sectionSub}>
								Instructions and rules that every new native Pi and ACP thread in this project reads and
								follows.
							</p>
							<textarea
								className={s.textarea}
								id="proj-instructions"
								maxLength={32768}
								onChange={(e) => setDraft({ ...draft, instructions: e.currentTarget.value })}
								placeholder="Think step by step, respect plugin-only boundaries, run checks before pushing…"
								rows={5}
								value={draft.instructions}
							/>
							<div className={s.charCount}>{draft.instructions.length.toLocaleString()} / 32,768</div>
						</div>

						<div className={s.panelCard}>
							<h3 style={{ margin: 0, fontSize: 15 }}>Default Models</h3>
							<div className={s.fieldRow}>
								<div>
									<div className={s.fieldLabel}>Coordinator (ACP or Pi)</div>
									<div className={s.cardSub}>Preferred lead model for planning and orchestration</div>
								</div>
								<select
									aria-label="Coordinator model"
									className={s.select}
									onChange={(e) => setDraft({ ...draft, coordinatorModel: e.currentTarget.value })}
									style={{ maxWidth: 280 }}
									value={draft.coordinatorModel}
								>
									<option value="">Default session model</option>
									{acpOptions.length > 0 ? (
										<optgroup label="ACP Clients (Local Host · TOS-safe)">
											{acpOptions.map((o) => (
												<option key={o.value} value={o.value}>
													{o.label}
												</option>
											))}
										</optgroup>
									) : null}
									<optgroup label="Native Pi / Bifrost Models">
										{nativeModels.map((o) => (
											<option key={o.value} value={o.value}>
												{o.label}
											</option>
										))}
									</optgroup>
								</select>
							</div>
							<div className={s.fieldRow}>
								<div>
									<div className={s.fieldLabel}>Threads / Workers (Local or InstaBox VM)</div>
									<div className={s.cardSub}>Native Pi/Bifrost model for coding &amp; test execution</div>
								</div>
								<select
									aria-label="Threads model"
									className={s.select}
									onChange={(e) => setDraft({ ...draft, threadModel: e.currentTarget.value })}
									style={{ maxWidth: 280 }}
									value={draft.threadModel}
								>
									<option value="">Default session model</option>
									{nativeModels.map((o) => (
										<option key={o.value} value={o.value}>
											{o.label}
										</option>
									))}
								</select>
							</div>
						</div>

						<div className={s.panelCard}>
							<label className={s.fieldRow}>
								<div>
									<div className={s.fieldLabel}>Continue threads automatically when usage limits reset</div>
									<div className={s.cardSub}>Integrates with auto-continue for long-running project tasks</div>
								</div>
								<input
									checked={draft.autoContinue}
									onChange={(e) => setDraft({ ...draft, autoContinue: e.currentTarget.checked })}
									type="checkbox"
								/>
							</label>
							<hr className={s.divider} />
							<label className={s.fieldRow}>
								<div>
									<div className={s.fieldLabel}>
										Let other projects read this project&apos;s threads and memory
									</div>
									<div className={s.cardSub}>Scopes cross-project Knowledge and handoff context</div>
								</div>
								<input
									checked={draft.crossProjectRead}
									onChange={(e) => setDraft({ ...draft, crossProjectRead: e.currentTarget.checked })}
									type="checkbox"
								/>
							</label>
							<hr className={s.divider} />
							<label className={s.fieldRow}>
								<div>
									<div className={s.fieldLabel}>Let this project and other projects message each other</div>
									<div className={s.cardSub}>Allows agent-to-agent / reviewed handoffs across projects</div>
								</div>
								<input
									checked={draft.crossProjectMessage}
									onChange={(e) => setDraft({ ...draft, crossProjectMessage: e.currentTarget.checked })}
									type="checkbox"
								/>
							</label>
						</div>

						<div className={s.fieldRow}>
							<div>
								<button
									className={s.primaryBtn}
									disabled={action.pending}
									onClick={() => void save()}
									type="button"
								>
									{action.pending ? "Saving…" : "Save general settings"}
								</button>{" "}
								{savedNote ? <span className={s.cardSub}>{savedNote}</span> : null}
							</div>
							<button className={s.secondaryBtn} onClick={() => void archiveProject()} type="button">
								Archive project
							</button>
						</div>
					</>
				)}

				{tab === "memory" && (
					<>
						<div>
							<h2 className={s.sectionTitle}>Memory</h2>
							<p className={s.sectionSub}>
								Initial project goal, MEMORY.md summary, and durable notes shared across threads.
							</p>
						</div>

						<div className={s.fieldCol}>
							<label className={s.fieldLabel} htmlFor="proj-goal">
								Initial goal
							</label>
							<textarea
								className={s.textarea}
								id="proj-goal"
								maxLength={8000}
								onChange={(e) => setDraft({ ...draft, goal: e.currentTarget.value })}
								placeholder="Unify multi-repo development with local folders and optional cloud InstaBox threads…"
								rows={3}
								value={draft.goal}
							/>
							<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
								<button className={s.secondaryBtn} onClick={() => void save()} type="button">
									Save goal
								</button>
								<span className={s.charCount}>{draft.goal.length.toLocaleString()} / 8,000</span>
							</div>
						</div>

						<div className={s.panelCard}>
							<h3 style={{ margin: 0, fontSize: 15 }}>Read every thread</h3>
							<div className={s.listRow}>
								<div>
									<strong className={s.mono}>MEMORY.md</strong>
									<div className={s.cardSub}>
										{draft.goal ? draft.goal.slice(0, 90) : `${item.name} project summary & shared Knowledge`}
									</div>
								</div>
								<span className={s.cardSub}>Updated {fmtShortDate(draft.updatedAt)}</span>
							</div>
						</div>

						<div className={s.panelCard}>
							<h3 style={{ margin: 0, fontSize: 15 }}>Memory files ({draft.memoryNotes.length})</h3>
							{draft.memoryNotes.length === 0 ? (
								<p className={s.sectionSub}>
									No project memory notes yet. Add a durable fact, decision, or architecture note below.
								</p>
							) : (
								draft.memoryNotes.map((note) => (
									<div className={s.listRow} key={note.id}>
										<div style={{ minWidth: 0 }}>
											<div className={s.mono}>{note.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md</div>
											<div className={s.cardSub}>{note.body}</div>
										</div>
										<div style={{ display: "flex", alignItems: "center", gap: 8, flex: "none" }}>
											<span className={s.cardSub}>Updated {fmtShortDate(note.updatedAt)}</span>
											<button
												aria-label="Remove memory note"
												className={s.ghostBtn}
												onClick={() => void removeMemoryNote(note.id)}
												type="button"
											>
												✕
											</button>
										</div>
									</div>
								))
							)}
						</div>

						<form
							className={s.quickNoteBar}
							onSubmit={(e) => {
								e.preventDefault();
								void addQuickNote();
							}}
						>
							<input
								aria-label="Add project memory note"
								onChange={(e) => setQuickNote(e.currentTarget.value)}
								placeholder="Add a durable project note (e.g. Never modify Pi Roam core binaries)…"
								value={quickNote}
							/>
							<button className={s.primaryBtn} disabled={!quickNote.trim() || action.pending} type="submit">
								↑
							</button>
						</form>
					</>
				)}

				{tab === "environment" && (
					<>
						<div>
							<h2 className={s.sectionTitle}>Environment</h2>
							<p className={s.sectionSub}>
								This project lives on This device with cloned GitHub repositories. Individual threads can run
								locally (Pi or ACP) or optionally launch in an InstaBox VM.
							</p>
						</div>

						<div className={s.panelCard}>
							<div className={s.fieldRow} style={{ padding: 0 }}>
								<div>
									<h3 style={{ margin: 0, fontSize: 15 }}>Local workspace · This device</h3>
									<div className={s.cardSub}>
										All repositories below clone directly into subdirectories of this folder via host gh / git
									</div>
								</div>
								<button
									className={s.secondaryBtn}
									disabled={!projectFolder || draft.repos.length === 0 || action.pending}
									onClick={() => void syncLocalRepos()}
									type="button"
								>
									{action.pending ? "Syncing…" : "Fetch / clone all repos"}
								</button>
							</div>

							<div className={s.fieldCol}>
								<label className={s.fieldLabel} htmlFor={projectFolderId}>
									Project folder
								</label>
								<div style={{ display: "flex", gap: 8, alignItems: "center" }}>
									<div style={{ flex: 1 }}>
										<BrowsableFolderInput
											className={s.input}
											id={projectFolderId}
											onChange={(nextFolder) =>
												setDraft({
													...draft,
													folder: nextFolder,
													localFolders: nextFolder.trim() ? [nextFolder.trim()] : draft.localFolders,
												})
											}
											placeholder="/home/user/projects/my-project"
											value={projectFolder}
											workspace={pi}
										/>
									</div>
									<button className={s.secondaryBtn} onClick={() => void save()} type="button">
										Save path
									</button>
								</div>
							</div>

							<hr className={s.divider} />

							<div className={s.fieldCol}>
								<div className={s.fieldLabel}>Repositories ({draft.repos.length})</div>
								{draft.repos.map((repo) => {
									const lastRes = repoResults.find((r) => r.fullName === repo.fullName);
									return (
										<div className={s.listRow} key={repo.fullName}>
											<div style={{ minWidth: 0 }}>
												<strong className={s.mono}>{repo.fullName}</strong>
												<div className={s.cardSub}>
													Local:{" "}
													<span className={s.mono}>
														{projectFolder
															? `${projectFolder.replace(/\/+$/, "")}/${repo.subdir}`
															: repo.subdir}
													</span>
													{repo.branch ? ` · branch: ${repo.branch}` : " · default branch"}
												</div>
												{lastRes ? <div className={s.cardSub}>{lastRes.detail}</div> : null}
											</div>
											<div style={{ display: "flex", alignItems: "center", gap: 6, flex: "none" }}>
												{lastRes ? (
													<span
														className={`${s.pill} ${lastRes.status === "error" ? s.pillDanger : s.pillAccent}`}
													>
														{lastRes.status}
													</span>
												) : null}
												<button
													className={s.ghostBtn}
													onClick={() =>
														void save({
															...draft,
															repos: draft.repos.filter((r) => r.fullName !== repo.fullName),
														})
													}
													type="button"
												>
													Remove
												</button>
											</div>
										</div>
									);
								})}

								<div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
									<input
										aria-label="GitHub repository"
										className={s.input}
										list="proj-env-gh-repos"
										onChange={(e) => setNewRepo(e.currentTarget.value)}
										placeholder="owner/repo (or pick from GitHub)"
										style={{ flex: "2 1 220px" }}
										value={newRepo}
									/>
									<datalist id="proj-env-gh-repos">
										{ghRepos.map((r) => (
											<option key={r.id} value={r.name} />
										))}
									</datalist>
									<input
										aria-label="Branch (optional)"
										className={s.input}
										onChange={(e) => setNewBranch(e.currentTarget.value)}
										placeholder="branch (optional)"
										style={{ flex: "1 1 120px" }}
										value={newBranch}
									/>
									<button
										className={s.secondaryBtn}
										disabled={!newRepo.trim() || action.pending}
										onClick={() => void addAndCloneRepo()}
										type="button"
									>
										+ Add &amp; clone repo
									</button>
								</div>
							</div>
						</div>

						<div className={s.panelCard}>
							<div className={s.fieldRow} style={{ padding: 0 }}>
								<div>
									<h3 style={{ margin: 0, fontSize: 15 }}>Optional InstaBox VM defaults (per thread)</h3>
									<div className={s.cardSub}>
										Used when you choose InstaBox VM on a specific thread in this project
									</div>
								</div>
								<span className={`${s.pill} ${s.pillAccent}`}>Per-thread opt-in</span>
							</div>

							<div className={s.fieldRow}>
								<span className={s.fieldLabel}>Default thread target</span>
								<select
									aria-label="Default thread target"
									className={s.select}
									onChange={(e) =>
										setDraft({
											...draft,
											defaultExecution: e.currentTarget.value as "local" | "instabox",
										})
									}
									value={draft.defaultExecution ?? "local"}
								>
									<option value="local">Local (This device · Pi or ACP)</option>
									<option value="instabox">InstaBox VM (Native Pi)</option>
								</select>
							</div>

							<div className={s.fieldRow}>
								<span className={s.fieldLabel}>Preferred Fleet VM</span>
								<select
									aria-label="Project InstaBox VM"
									className={s.select}
									onChange={(e) => setDraft({ ...draft, instaboxMachineId: e.currentTarget.value })}
									value={draft.instaboxMachineId}
								>
									<option value="">Choose per thread / Auto-provision ({draft.instaboxTemplate})</option>
									{boxRows.map((b) => (
										<option key={b.thing} value={b.thing}>
											{b.name} ({b.thing.slice(-6)})
										</option>
									))}
								</select>
							</div>

							<div className={s.fieldRow}>
								<span className={s.fieldLabel}>Workspace root inside VM</span>
								<input
									className={s.input}
									onChange={(e) => setDraft({ ...draft, instaboxWorkspaceRoot: e.currentTarget.value })}
									value={draft.instaboxWorkspaceRoot}
								/>
							</div>

							<label className={s.fieldRow}>
								<div>
									<div className={s.fieldLabel}>Use InstaBox GitHub Org Secret proxy inside VMs</div>
									<div className={s.cardSub}>
										Clones private repos over HTTPS inside cloud VMs without storing raw GitHub tokens in Pi
										Roam
									</div>
								</div>
								<input
									checked={draft.instaboxGithubSecret}
									onChange={(e) => setDraft({ ...draft, instaboxGithubSecret: e.currentTarget.checked })}
									type="checkbox"
								/>
							</label>

							<div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
								<button className={s.primaryBtn} onClick={() => void save()} type="button">
									Save VM defaults
								</button>
								<button className={s.secondaryBtn} onClick={() => void runSyncPlan()} type="button">
									Preview VM clone commands
								</button>
							</div>

							{syncPlan ? (
								<div className={s.fieldCol}>
									<div className={s.cardSub}>{syncPlan.note}</div>
									{syncPlan.commands.length > 0 ? (
										<pre className={s.planPre}>{syncPlan.commands.join("\n")}</pre>
									) : null}
								</div>
							) : null}
						</div>
					</>
				)}

				{tab === "usage" && (
					<>
						<div>
							<h2 className={s.sectionTitle}>Usage</h2>
							<p className={s.sectionSub}>
								Last 30 days of threads, memory notes, and token distribution for this project.
							</p>
						</div>

						<div className={s.usageStats}>
							<div className={s.usageStat}>
								<strong>{sessions.length + acpRows.length}</strong>
								<span>Threads</span>
							</div>
							<div className={s.usageStat}>
								<strong>{draft.memoryNotes.length}</strong>
								<span>Memory notes</span>
							</div>
							<div className={s.usageStat}>
								<strong>{draft.repos.length}</strong>
								<span>Repos</span>
							</div>
							<div className={s.usageStat}>
								<strong>${totals.cost.toFixed(2)}</strong>
								<span>Est. spend</span>
							</div>
						</div>

						<div className={s.panelCard}>
							<div className={s.fieldRow} style={{ padding: 0 }}>
								<span className={s.fieldLabel}>Tokens</span>
								<strong>{fmtTokens(totals.sum)}</strong>
							</div>
							<div className={s.tokenBar}>
								{totals.sum > 0 ? (
									<>
										<span
											style={{ width: `${(totals.input / totals.sum) * 100}%`, background: "#3b82f6" }}
											title={`Input: ${fmtTokens(totals.input)}`}
										/>
										<span
											style={{ width: `${(totals.output / totals.sum) * 100}%`, background: "#f97316" }}
											title={`Output: ${fmtTokens(totals.output)}`}
										/>
										<span
											style={{ width: `${(totals.cacheWrite / totals.sum) * 100}%`, background: "#10b981" }}
											title={`Cache write: ${fmtTokens(totals.cacheWrite)}`}
										/>
										<span
											style={{ width: `${(totals.cacheRead / totals.sum) * 100}%`, background: "#eab308" }}
											title={`Cache read: ${fmtTokens(totals.cacheRead)}`}
										/>
									</>
								) : null}
							</div>
							<div className={s.legend}>
								<span className={s.legendItem}>
									<i className={s.swatch} style={{ background: "#3b82f6" }} /> Input {fmtTokens(totals.input)}
								</span>
								<span className={s.legendItem}>
									<i className={s.swatch} style={{ background: "#f97316" }} /> Output{" "}
									{fmtTokens(totals.output)}
								</span>
								<span className={s.legendItem}>
									<i className={s.swatch} style={{ background: "#10b981" }} /> Cache write{" "}
									{fmtTokens(totals.cacheWrite)}
								</span>
								<span className={s.legendItem}>
									<i className={s.swatch} style={{ background: "#eab308" }} /> Cache read{" "}
									{fmtTokens(totals.cacheRead)}
								</span>
							</div>
						</div>

						<div className={s.panelCard}>
							<table className={s.usageTable}>
								<thead>
									<tr>
										<th>Threads</th>
										<th>Responses</th>
										<th>Tokens</th>
										<th>Share</th>
									</tr>
								</thead>
								<tbody>
									{sessions.length === 0 ? (
										<tr>
											<td className={s.cardSub} colSpan={4}>
												No recorded Pi threads in this project yet.
											</td>
										</tr>
									) : (
										sessions.map((row) => {
											const st = projectSessionStats.find((x) => x.session === row.id);
											const rowTok = st ? st.input + st.output + st.cacheRead + st.cacheWrite : 0;
											const share = totals.sum > 0 ? Math.round((rowTok / totals.sum) * 100) : 0;
											return (
												<tr key={row.id}>
													<td>
														{openSession ? (
															<button
																className={s.ghostBtn}
																onClick={() => openSession(row.id)}
																style={{ padding: 0, textDecoration: "underline", color: "inherit" }}
																type="button"
															>
																{row.name}
															</button>
														) : (
															row.name
														)}
													</td>
													<td>{st?.responses ?? 0}</td>
													<td>{fmtTokens(rowTok)}</td>
													<td>{share}%</td>
												</tr>
											);
										})
									)}
								</tbody>
							</table>
						</div>
					</>
				)}

				{pendingSeed ? (
					<SeedProjectMessage
						onDone={(sid) => {
							setPendingSeed(null);
							openSession?.(sid);
						}}
						session={pendingSeed.session}
						text={pendingSeed.text}
					/>
				) : null}
				<ErrorLine text={action.error} />
			</main>
		</div>
	);
}

function SeedProjectMessage({
	session,
	text,
	onDone,
}: {
	readonly session: SessionId;
	readonly text: string;
	readonly onDone: (session: SessionId) => void;
}) {
	const feed = useHeld(AgentConversation, { session, conversation: ROOT_MAIN }, NO_READ);
	const send = feed.kind === "ready" ? feed.held.can.send : undefined;
	const action = useAction();
	const begun = useRef(false);
	const fire = useEffectEvent(async () => {
		if (begun.current || feed.kind === "loading") return;
		begun.current = true;
		if (send) {
			await action.run((ctx) =>
				send.submit({ parts: [text], whenBusy: "followUp", requestId: `projects-seed-${session}` }, ctx),
			);
		}
		onDone(session);
	});
	useEffect(() => {
		if (feed.kind !== "loading") void fire();
	}, [feed.kind]);
	return null;
}

function ProjectsStandaloneApp() {
	return <ProjectsHub />;
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	appView(self, {
		id: ProjectsApp,
		title: messages.message("title"),
		icon: FolderIcon,
		component: ProjectsStandaloneApp,
	});
	self.contribute(AscendViews, [
		{
			id: "projects",
			label: "Projects",
			description: "Local multi-repo projects with memory, instructions, per-thread InstaBox, and usage",
			icon: FolderIcon,
			order: 25,
			primary: true,
			component: ProjectsHub,
		},
	]);
});
