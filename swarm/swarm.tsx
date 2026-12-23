// Swarm: Spaces-inspired multi-worker orchestration. One Lead coordinates parallel workers with granular
// per-worker models, reasoning levels, machines/VMs, tool scopes, fresh/fork context, optional Shared Box +
// parallel git worktrees (including 1-click big InstaBox VM provisioning), and ACP Brains-on-Host / Hands-in-VM lanes.

import { Button, Input } from "@earendil-works/elanor-react";
import {
	type FolderPath,
	PI_WORKSPACE,
	type SessionId,
	sessionOf,
	type ThingId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { LocationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	ChevronRightIcon,
	CloseIcon,
	ErrorLine,
	useAction,
	useHeld,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { LocationPicker, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { memo, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { AcpProviderKind } from "../acp/contract.ts";
import type { AscendViewProps } from "../ascend/contract.web.ts";
import {
	type CloudState,
	INSTABOX_SIZE_PRESETS,
	InstaboxControllerKind,
	type InstaboxMachineId,
	InstaboxMachineKind,
} from "../fleet-instabox/contract.ts";
import pieces from "../shared/sessions/pieces.module.css";
import { SessionRow } from "../shared/sessions/row.tsx";
import { usePi, useSessions } from "../shared/sessions/sessions.ts";
import { MainTalk, Talk } from "../shared/sessions/talk.tsx";
import {
	type AcpHandsTarget,
	type ContextMode,
	type SharedBoxPlan,
	swarmMessage,
	swarmVmName,
	type ToolScope,
	type WorkerSeat,
} from "./brief.ts";
import styles from "./swarm.module.css";
import { SWARMS_MAX, type SwarmRun, SwarmsPreference } from "./swarm.ts";

type Rows = Parameters<typeof ModelPicker>[0]["models"];

type FleetVmInfo = {
	readonly thing: ThingId;
	readonly name: string;
	readonly cloudMachineId: string;
	readonly machineName: string;
	readonly cloudState: CloudState | undefined;
	readonly workspaceDir: string;
};

const VM_READ = ["machineId", "machineName", "cloudState", "workspaceDir"] as const;

export function Swarm({ piece, onPiece }: AscendViewProps) {
	const pi = usePi();
	const sessions = useSessions(pi);
	const open = (session: string) => onPiece([session], "push");
	const [swarms] = usePreference(SwarmsPreference);
	const shown = swarms.find(({ session }) => session === piece[0]);
	if (shown !== undefined) return <SwarmPage key={shown.session} swarm={shown} />;
	const rows = swarms.flatMap((swarm) => {
		const session = sessions.rows.find(({ id }) => id === swarm.session);
		return session === undefined ? [] : [{ swarm, session }];
	});
	return (
		<div className={styles.scroll} data-ascend-swarm="">
			<div className={styles.wrap}>
				{pi === PI_WORKSPACE ? null : <NewSwarm onOpen={open} pi={pi} />}
				{rows.length === 0 ? null : (
					<section className={styles.card}>
						<h3>
							Your swarms <span>{rows.length}</span>
						</h3>
						{rows.map(({ session }) => (
							<SessionRow
								end={<span className={styles.kind}>Swarm</span>}
								key={session.id}
								onOpen={() => open(session.id)}
								session={session}
							/>
						))}
					</section>
				)}
			</div>
		</div>
	);
}

/** Starter worker lanes picked from whatever models this Pi offers. */
function firstWorkers(rows: Rows): WorkerSeat[] {
	const offered = (rows ?? []).flatMap(({ provider, models }) =>
		models.map(({ model }): ModelChoice => ({ provider, model, thinking: "medium" })),
	);
	const picked: WorkerSeat[] = [];
	for (const [name, pattern, lens, toolScope] of [
		["builder", /claude.*sonnet|gpt|deepseek/i, "implementation", "all"],
		["reviewer", /claude|gpt|qwen|glm/i, "review & verification", "read-only"],
	] as const) {
		const model = offered.find((one) => pattern.test(one.model) && !picked.some((s) => s.model.model === one.model));
		if (model !== undefined) picked.push({ name, model, lens, toolScope, context: "fresh" });
	}
	for (const model of offered) {
		if (picked.length >= 2) break;
		if (!picked.some((seat) => seat.model.model === model.model))
			picked.push({ name: `worker-${picked.length + 1}`, model, lens: "", toolScope: "all", context: "fresh" });
	}
	return picked;
}

const NO_READ = [] as const;
const SEATS_MAX = 8;
const TITLE_MAX = 80;
const DEFAULT_BIG_VM_SIZE = "8/16384";

type Sending = { readonly swarm: SwarmRun; readonly text: string };
type SharedBoxSource = "existing" | "provision";

const WatchFleetVm = memo(function WatchFleetVm({
	workspace,
	thing,
	name,
	onReport,
}: {
	readonly workspace: WorkspaceId;
	readonly thing: ThingId;
	readonly name: string;
	readonly onReport: (info: FleetVmInfo) => void;
}) {
	const hold = useThing(InstaboxMachineKind, workspace, thing as InstaboxMachineId, VM_READ);
	const data =
		hold.kind === "ready" ? (hold.held.data as Partial<Record<(typeof VM_READ)[number], unknown>>) : undefined;
	const cloudMachineId = typeof data?.machineId === "string" ? data.machineId : "";
	const machineName = typeof data?.machineName === "string" && data.machineName ? data.machineName : name;
	const cloudState = typeof data?.cloudState === "string" ? (data.cloudState as CloudState) : undefined;
	const workspaceDir = typeof data?.workspaceDir === "string" ? data.workspaceDir : "";
	useEffect(() => {
		onReport({ thing, name, cloudMachineId, machineName, cloudState, workspaceDir });
	}, [thing, name, cloudMachineId, machineName, cloudState, workspaceDir, onReport]);
	return null;
});

function acpHandsSelectValue(hands: AcpHandsTarget | undefined): string {
	if (hands === undefined || hands.mode === "local") return "local";
	if (hands.mode === "shared-swarm-vm") return "shared-swarm-vm";
	if (hands.mode === "provision-on-demand") return "provision-on-demand";
	return `vm:${hands.machineThingId}`;
}

function acpHandsBadge(hands: AcpHandsTarget | undefined): string | undefined {
	if (hands === undefined || hands.mode === "local") return undefined;
	if (hands.mode === "shared-swarm-vm") return "Hands: Shared VM";
	if (hands.mode === "provision-on-demand") return "Hands: New InstaBox VM";
	return `Hands: ${hands.machineName}`;
}

function NewSwarm({ pi, onOpen }: { readonly pi: WorkspaceId; readonly onOpen: (session: string) => void }) {
	const place = useWorkspace(pi, NO_READ);
	const make = place.kind === "ready" ? place.held.can.make : undefined;
	const offered = useSessionModels(pi, "new");
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const acpProviders = useThings(pi, { kind: AcpProviderKind });
	const acpRows = acpProviders.kind === "ready" ? acpProviders.rows : [];
	const fleetMachines = useThings(pi, { kind: InstaboxMachineKind });
	const fleetControllers = useThings(pi, { kind: InstaboxControllerKind });
	const fleetReady = fleetControllers.kind === "ready" && fleetControllers.rows.length > 0;
	const fleetRows = fleetMachines.kind === "ready" ? fleetMachines.rows : [];
	const [vmDetails, setVmDetails] = useState<ReadonlyMap<string, FleetVmInfo>>(() => new Map());

	const reportVm = useCallback((info: FleetVmInfo) => {
		setVmDetails((cur) => {
			const prev = cur.get(info.thing);
			if (
				prev?.name === info.name &&
				prev.machineName === info.machineName &&
				prev?.cloudMachineId === info.cloudMachineId &&
				prev?.cloudState === info.cloudState &&
				prev?.workspaceDir === info.workspaceDir
			) {
				return cur;
			}
			const next = new Map(cur);
			next.set(info.thing, info);
			return next;
		});
	}, []);

	const vms = useMemo<readonly FleetVmInfo[]>(
		() =>
			fleetRows.map(
				(row) =>
					vmDetails.get(row.thing) ?? {
						thing: row.thing,
						name: row.name,
						cloudMachineId: "",
						machineName: row.name,
						cloudState: undefined,
						workspaceDir: "",
					},
			),
		[fleetRows, vmDetails],
	);

	const [words, setWords] = useState("");
	const [ownSeats, setSeats] = useState<readonly WorkerSeat[]>();
	const [ownLead, setLead] = useState<ModelChoice>();
	const [location, setLocation] = useState<LocationChoice | null>(null);
	const [atOnce, setAtOnce] = useState(3);
	const [planFirst, setPlanFirst] = useState(true);
	const [sharedWorktrees, setSharedWorktrees] = useState(false);
	const [sharedSource, setSharedSource] = useState<SharedBoxSource>("existing");
	const [vmSize, setVmSize] = useState<string>(DEFAULT_BIG_VM_SIZE);
	const [vmSnapshotOrTemplate, setVmSnapshotOrTemplate] = useState("");
	const [vmFolder, setVmFolder] = useState("");
	const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set());
	const [sending, setSending] = useState<Sending>();
	const action = useAction();
	const seats = useMemo(() => ownSeats ?? firstWorkers(models), [ownSeats, models]);
	const lead = ownLead ?? seats[0]?.model;
	const chosenSize = INSTABOX_SIZE_PRESETS.find((preset) => preset.value === vmSize) ?? INSTABOX_SIZE_PRESETS[0];

	const selectedLocationMachineId =
		location?.kind === "folder"
			? location.location.machine
			: location?.kind === "scratch"
				? location.machine
				: undefined;
	const selectedLocationVm =
		selectedLocationMachineId !== undefined ? vms.find((vm) => vm.thing === selectedLocationMachineId) : undefined;
	const sharedTargetsInstabox =
		sharedWorktrees && ((sharedSource === "provision" && fleetReady) || selectedLocationVm !== undefined);

	const change = (at: number, next: Partial<WorkerSeat>) =>
		setSeats(seats.map((seat, each) => (each === at ? { ...seat, ...next } : seat)));
	const toggleExpand = (at: number) =>
		setExpanded((cur) => {
			const next = new Set(cur);
			if (!next.delete(at)) next.add(at);
			return next;
		});

	const start = async () => {
		if (make === undefined || lead === undefined) return;
		const said = words.trim();
		const title = said.split("\n")[0]!.slice(0, TITLE_MAX);
		const result = await action.run(async (ctx) => {
			let sessionLocation: LocationChoice | null = location;
			let sharedBox: SharedBoxPlan | undefined;

			if (sharedWorktrees) {
				if (sharedSource === "provision" && fleetReady) {
					const vmName = swarmVmName(title);
					const ref = vmSnapshotOrTemplate.trim();
					const isSnapshot = /^snap[_-]/i.test(ref);
					const trimmedFolder = vmFolder.trim();
					const madeVm = await make.makeThing(
						{
							kind: InstaboxMachineKind.name,
							name: vmName,
							input: {
								mode: "provision",
								machineName: vmName,
								...(ref !== "" ? (isSnapshot ? { snapshotId: ref } : { template: ref }) : {}),
								...(chosenSize.vcpus !== undefined ? { vcpus: chosenSize.vcpus } : {}),
								...(chosenSize.memMiB !== undefined ? { memMiB: chosenSize.memMiB } : {}),
								...(trimmedFolder !== "" ? { workspaceDir: trimmedFolder } : {}),
							},
						},
						ctx,
					);
					const newMachineId = madeVm.thing as MachineId;
					sessionLocation =
						trimmedFolder !== ""
							? { kind: "folder", location: { machine: newMachineId, folder: trimmedFolder as FolderPath } }
							: { kind: "scratch", machine: newMachineId };
					sharedBox = {
						enabled: true,
						machineThingId: newMachineId,
						machineName: vmName,
						...(trimmedFolder !== "" ? { workspaceDir: trimmedFolder } : {}),
						specLabel: chosenSize.label,
						isInstabox: true,
					};
				} else {
					sharedBox = {
						enabled: true,
						...(selectedLocationMachineId ? { machineThingId: selectedLocationMachineId } : {}),
						...(selectedLocationVm ? { machineName: selectedLocationVm.machineName } : {}),
						...(selectedLocationVm?.cloudMachineId ? { cloudMachineId: selectedLocationVm.cloudMachineId } : {}),
						...(location?.kind === "folder"
							? { workspaceDir: location.location.folder }
							: selectedLocationVm?.workspaceDir
								? { workspaceDir: selectedLocationVm.workspaceDir }
								: {}),
						isInstabox: selectedLocationVm !== undefined,
					};
				}
			}

			const madeSession = await make.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					name: title,
					input: { model: lead, ...(sessionLocation === null ? {} : { location: sessionLocation }) },
				},
				ctx,
			);
			return { session: sessionOf(madeSession.workspace), sharedBox };
		});
		if (result.kind !== "done") return;
		setSending({
			swarm: { session: result.value.session, title, at: Date.now() },
			text: swarmMessage(said, seats, { atOnce, planFirst, sharedBox: result.value.sharedBox }),
		});
	};

	return (
		<form
			className={styles.form}
			data-ascend-new-swarm=""
			onSubmit={(event) => {
				event.preventDefault();
				void start();
			}}
		>
			{fleetRows.map((row) => (
				<WatchFleetVm key={row.thing} name={row.name} onReport={reportVm} thing={row.thing} workspace={pi} />
			))}
			<header>
				<h2>Start a Swarm</h2>
				<span className={styles.kind}>Lead + parallel workers</span>
			</header>
			<p className={styles.quietLine}>
				Talk to one Lead orchestrator while workers execute in parallel — each with its own model, reasoning level,
				machine/VM, and tool scope.
			</p>
			<textarea
				aria-label="The job"
				onChange={(event) => setWords(event.currentTarget.value)}
				placeholder="Describe the job to split across workers…"
				rows={3}
				value={words}
			/>
			<fieldset>
				<legend>Workers</legend>
				{seats.map((seat, at) => {
					const openMore = expanded.has(at);
					const isAcp = (seat.acpProviderId ?? "") !== "";
					const handsBadge = isAcp ? acpHandsBadge(seat.acpHands) : undefined;
					const hasExtra =
						(seat.location !== undefined && seat.location !== null) ||
						(seat.toolScope !== undefined && seat.toolScope !== "all") ||
						seat.context === "fork" ||
						isAcp;
					return (
						// biome-ignore lint/suspicious/noArrayIndexKey: seat order is edited in place.
						<div className={styles.seatCard} key={at}>
							<div className={styles.seat}>
								<Input
									aria-label="Worker name"
									onChange={(event) => change(at, { name: event.currentTarget.value })}
									value={seat.name}
								/>
								<span className={styles.seatModel}>
									{isAcp ? (
										<span className={styles.acpLaneWrap}>
											<span className={styles.acpLaneTag}>ACP · {seat.acpProviderName || "Provider"}</span>
											{handsBadge ? <span className={styles.acpHandsTag}>{handsBadge}</span> : null}
										</span>
									) : (
										<ModelPicker
											models={models}
											onChange={(model) => change(at, { model })}
											value={seat.model}
											variant="ghost"
										/>
									)}
								</span>
								<Input
									aria-label="Role or lane"
									onChange={(event) => change(at, { lens: event.currentTarget.value })}
									placeholder="Role / lane (e.g. backend, tests)"
									value={seat.lens}
								/>
								<div className={styles.seatActions}>
									<button
										aria-expanded={openMore}
										aria-label={`Configure ${seat.name} machine, tools and context`}
										className={styles.moreBtn}
										data-active={hasExtra ? "" : undefined}
										onClick={() => toggleExpand(at)}
										title="Machine, tool scope, fresh/fork, ACP lane & Hands VM"
										type="button"
									>
										<ChevronRightIcon />
										<span>Options</span>
									</button>
									<button
										aria-label={`Remove ${seat.name}`}
										className={pieces.icon}
										disabled={seats.length <= 1}
										onClick={() => setSeats(seats.filter((_, each) => each !== at))}
										type="button"
									>
										<CloseIcon />
									</button>
								</div>
							</div>
							{openMore ? (
								<div className={styles.seatExtras}>
									{acpRows.length > 0 ? (
										<label className={styles.extraField}>
											<span>Runtime</span>
											<select
												onChange={(event) => {
													const id = event.currentTarget.value;
													const picked = acpRows.find((r) => r.thing === id);
													change(
														at,
														id === ""
															? { acpProviderId: "", acpProviderName: "", acpHands: undefined }
															: {
																	acpProviderId: id,
																	acpProviderName: picked?.name ?? "",
																	acpHands: sharedTargetsInstabox
																		? { mode: "shared-swarm-vm" }
																		: { mode: "local" },
																	toolScope: "all",
																	context: "fresh",
																	location: undefined,
																},
													);
												}}
												value={seat.acpProviderId ?? ""}
											>
												<option value="">Pi subagent</option>
												{acpRows.map((row) => (
													<option key={row.thing} value={row.thing}>
														ACP · {row.name}
													</option>
												))}
											</select>
										</label>
									) : null}
									{isAcp ? (
										<>
											<label className={styles.extraField}>
												<span>Hands (VM)</span>
												<select
													aria-label={`Hands execution target for ${seat.name}`}
													onChange={(event) => {
														const value = event.currentTarget.value;
														if (value === "local") {
															change(at, { acpHands: { mode: "local" } });
														} else if (value === "shared-swarm-vm") {
															change(at, { acpHands: { mode: "shared-swarm-vm" } });
														} else if (value === "provision-on-demand") {
															change(at, { acpHands: { mode: "provision-on-demand" } });
														} else if (value.startsWith("vm:")) {
															const vmId = value.slice(3);
															const picked = vms.find((vm) => vm.thing === vmId);
															if (picked !== undefined) {
																change(at, {
																	acpHands: {
																		mode: "instabox-vm",
																		machineThingId: picked.thing,
																		machineName: picked.machineName,
																		...(picked.cloudMachineId
																			? { cloudMachineId: picked.cloudMachineId }
																			: {}),
																		...(picked.workspaceDir
																			? { workspaceDir: picked.workspaceDir }
																			: {}),
																	},
																});
															}
														}
													}}
													value={acpHandsSelectValue(seat.acpHands)}
												>
													<option value="local">Local host only</option>
													{sharedWorktrees ? (
														<option value="shared-swarm-vm">Swarm shared InstaBox VM (worktree)</option>
													) : null}
													{vms.map((vm) => (
														<option key={vm.thing} value={`vm:${vm.thing}`}>
															InstaBox · {vm.machineName}
															{vm.cloudState ? ` (${vm.cloudState})` : ""}
														</option>
													))}
													<option value="provision-on-demand">Provision dedicated InstaBox VM</option>
												</select>
											</label>
											<span className={styles.quietLine}>
												Brains &amp; credentials stay on this host; hands execute in the chosen InstaBox VM.
											</span>
										</>
									) : (
										<>
											<label className={styles.extraField}>
												<span>Tools</span>
												<select
													onChange={(event) =>
														change(at, { toolScope: event.currentTarget.value as ToolScope })
													}
													value={seat.toolScope ?? "all"}
												>
													<option value="all">All tools</option>
													<option value="read-only">Read-only</option>
													<option value="chat-only">Chat only</option>
												</select>
											</label>
											<label className={styles.extraField}>
												<span>Context</span>
												<select
													onChange={(event) =>
														change(at, { context: event.currentTarget.value as ContextMode })
													}
													value={seat.context ?? "fresh"}
												>
													<option value="fresh">Fresh</option>
													<option value="fork">Fork from Lead</option>
												</select>
											</label>
											<span className={styles.extraField}>
												<span>Machine</span>
												<LocationPicker
													look="phrase"
													onChange={(next) => change(at, { location: next })}
													takes="choice"
													value={seat.location ?? null}
													workspace={pi}
												/>
												{sharedWorktrees && (seat.location === undefined || seat.location === null) ? (
													<em className={styles.inheritHint}>Inherits shared box + worktree</em>
												) : null}
											</span>
										</>
									)}
								</div>
							) : null}
						</div>
					);
				})}
				{seats.length >= SEATS_MAX || lead === undefined ? null : (
					<button
						className={pieces.more}
						onClick={() =>
							setSeats([
								...seats,
								{
									name: `worker-${seats.length + 1}`,
									model: lead,
									lens: "",
									toolScope: "all",
									context: "fresh",
								},
							])
						}
						type="button"
					>
						<AddIcon /> Add worker
					</button>
				)}
			</fieldset>
			<div className={styles.sharedBar} data-active={sharedWorktrees ? "" : undefined}>
				<label className={styles.sharedToggle}>
					<input
						checked={sharedWorktrees}
						onChange={(event) => {
							const enabled = event.currentTarget.checked;
							setSharedWorktrees(enabled);
							if (enabled && fleetReady && location === null) {
								setSharedSource("provision");
							}
							if (!enabled && ownSeats !== undefined) {
								setSeats(
									ownSeats.map((s) =>
										s.acpHands?.mode === "shared-swarm-vm" ? { ...s, acpHands: { mode: "local" } } : s,
									),
								);
							}
						}}
						type="checkbox"
					/>
					<span>Shared box + parallel git worktrees</span>
					<small>One machine, isolated worktree per worker</small>
				</label>
				{sharedWorktrees ? (
					<div className={styles.sharedBody}>
						<label className={styles.extraField}>
							<span>Box</span>
							<select
								aria-label="Shared box source"
								onChange={(event) => setSharedSource(event.currentTarget.value as SharedBoxSource)}
								value={fleetReady ? sharedSource : "existing"}
							>
								<option value="existing">Use selected &ldquo;Works in&rdquo; machine</option>
								{fleetReady ? <option value="provision">Provision fresh InstaBox VM</option> : null}
							</select>
						</label>
						{sharedSource === "provision" && fleetReady ? (
							<>
								<label className={styles.extraField}>
									<span>Size</span>
									<select
										aria-label="New InstaBox VM size"
										onChange={(event) => setVmSize(event.currentTarget.value)}
										value={vmSize}
									>
										{INSTABOX_SIZE_PRESETS.map((preset) => (
											<option key={preset.value || "default"} value={preset.value}>
												{preset.label}
											</option>
										))}
									</select>
								</label>
								<label className={styles.extraField}>
									<span>Template / Snapshot</span>
									<input
										aria-label="Template or snapshot ID"
										className={styles.compactInput}
										onChange={(event) => setVmSnapshotOrTemplate(event.currentTarget.value)}
										placeholder="Fleet default (or snap_…)"
										type="text"
										value={vmSnapshotOrTemplate}
									/>
								</label>
								<label className={styles.extraField}>
									<span>Folder</span>
									<input
										aria-label="Workspace folder on new VM"
										className={styles.compactInput}
										onChange={(event) => setVmFolder(event.currentTarget.value)}
										placeholder="Scratch (or /data/workspace/…)"
										type="text"
										value={vmFolder}
									/>
								</label>
							</>
						) : null}
					</div>
				) : null}
			</div>
			<div className={styles.foot}>
				{lead === undefined ? null : (
					<span className={styles.inline}>
						Lead <ModelPicker models={models} onChange={setLead} value={lead} variant="ghost" />
					</span>
				)}
				{sharedWorktrees && sharedSource === "provision" && fleetReady ? (
					<span className={styles.inline}>
						Works in <span className={styles.acpLaneTag}>New InstaBox · {chosenSize.label}</span>
					</span>
				) : (
					<span className={styles.inline}>
						Works in
						<LocationPicker look="phrase" onChange={setLocation} takes="choice" value={location} workspace={pi} />
					</span>
				)}
				<label className={styles.inline}>
					At once
					<select onChange={(event) => setAtOnce(Number(event.currentTarget.value))} value={atOnce}>
						{[1, 2, 3, 4, 6, 8].map((count) => (
							<option key={count}>{count}</option>
						))}
					</select>
				</label>
				<label className={styles.inline}>
					<input
						checked={planFirst}
						onChange={(event) => setPlanFirst(event.currentTarget.checked)}
						type="checkbox"
					/>
					Plan first
				</label>
				<span className={pieces.gap} />
				<Button
					disabled={words.trim() === "" || lead === undefined || make === undefined}
					pending={action.pending || sending !== undefined}
					type="submit"
				>
					{sharedWorktrees && sharedSource === "provision" && fleetReady
						? "Provision VM & Start Swarm"
						: "Start Swarm"}
				</Button>
			</div>
			<ErrorLine text={action.error ?? (offered.kind === "failed" ? offered.error : undefined)} />
			{sending === undefined ? null : <FirstMessage {...sending} onSent={() => onOpen(sending.swarm.session)} />}
		</form>
	);
}

function FirstMessage({ swarm, text, onSent }: Sending & { readonly onSent: () => void }) {
	const session = swarm.session as SessionId;
	const feed = useHeld(AgentConversation, { session, conversation: ROOT_MAIN }, NO_READ);
	const send = feed.kind === "ready" ? feed.held.can.send : undefined;
	const [swarms, setSwarms] = usePreference(SwarmsPreference);
	const action = useAction();
	const begun = useRef(false);
	const go = useEffectEvent(async (submit: NonNullable<typeof send>) => {
		if (begun.current) return;
		begun.current = true;
		const result = await action.run(async (ctx) => {
			await submit.submit({ parts: [text], whenBusy: "followUp", requestId: `ascend-swarm-${session}` }, ctx);
			await setSwarms([swarm, ...swarms].slice(0, SWARMS_MAX), ctx);
		});
		if (result.kind === "done") onSent();
	});
	useEffect(() => {
		if (send !== undefined) void go(send);
	}, [send]);
	return <ErrorLine text={action.error ?? (feed.kind === "failed" ? feed.error : undefined)} />;
}

const SUBAGENTS = ["subagents"] as const;

function SwarmPage({ swarm }: { readonly swarm: SwarmRun }) {
	const session = swarm.session as SessionId;
	const agent = useSessionAgent(session, SUBAGENTS);
	const members = agent.kind === "ready" ? agent.held.data.subagents.rows.toReversed() : undefined;
	const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
	return (
		<div className={styles.run} data-ascend-swarm-run="">
			<section aria-label="Workers" className={styles.members}>
				{agent.kind === "failed" ? <ErrorLine text={agent.error} /> : null}
				{members === undefined || members.length > 0 ? null : (
					<p className={`${pieces.quiet} ${styles.membersEmpty}`}>Workers appear here as the Lead spawns them.</p>
				)}
				{members?.map(({ conversation, name, model, run }) => (
					<article
						data-ascend-member={name}
						data-folded={folded.has(conversation) ? "" : undefined}
						key={conversation}
					>
						<button
							aria-expanded={!folded.has(conversation)}
							onClick={() => {
								const next = new Set(folded);
								if (!next.delete(conversation)) next.add(conversation);
								setFolded(next);
							}}
							type="button"
						>
							<i className={pieces.runDot} data-run={run.kind} />
							<b>{name}</b>
							<small>{model?.model}</small>
							<span className={pieces.gap} />
							<small>{RUNS[run.kind]}</small>
						</button>
						{folded.has(conversation) ? null : (
							<Talk
								conversation={conversation}
								key={run.kind === "busy" ? "busy" : "rest"}
								session={session}
								writes={false}
							/>
						)}
					</article>
				))}
			</section>
			<section aria-label="The lead" className={styles.lead}>
				<MainTalk session={session} />
			</section>
		</div>
	);
}

const RUNS = { busy: "Working", failed: "Failed", stopped: "Stopped", idle: "Done" } as const;
