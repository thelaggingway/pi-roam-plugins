// Web facet for `checkpoints`: session side pane listing per-turn git-object checkpoints with copyable / agent rewind.

import { Button } from "@earendil-works/elanor-react";
import { defineFacet, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, HistoryIcon, useAction, useHeld, plugin as webPlugin } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, type SidePartProps, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useState } from "react";
import { ContextProviders, type SourceProps } from "../context-hub/contract.web.ts";
import { type CheckpointEntry, SessionCheckpoints } from "./contract.ts";
import { messages } from "./messages.ts";
import { Revisions } from "./revisions.tsx";

const checkpointsWeb = webPlugin("checkpoints");
const CheckpointsPaneToken = checkpointsWeb.sidePart<undefined>("pane");
const READ_REV = ["revision"] as const;

export default defineFacet((_host, self) => {
	self.contribute(ContextProviders, [
		{
			id: "checkpoints.revisions",
			title: "Repository changes",
			category: "development",
			description:
				"Read branch, recent commits and changed paths at this conversation’s location. No file contents.",
			explicit: true,
			surfaces: ["session"],
			source: Revisions,
		},
		{
			id: "checkpoints.snapshots",
			title: "Checkpoints",
			description: "Recent tree snapshots in this session · references only",
			category: "development",
			surfaces: ["session"],
			inline: true,
			source: CheckpointSource,
		},
	]);
	self.contribute(SessionParts, [
		sidePart({
			token: CheckpointsPaneToken,
			title: messages.message("paneTitle"),
			icon: HistoryIcon,
			component: CheckpointsPane,
		}),
	]);
	self.contribute(Translations, messages.translations);
});

function CheckpointSource({ session, report }: SourceProps) {
	return session ? <SessionSnapshots session={session} report={report} /> : null;
}

function SessionSnapshots({ session, report }: { session: SessionId; report: SourceProps["report"] }) {
	const hold = useHeld(SessionCheckpoints, { session }, READ_REV);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const { overlap } = useAction(held);
	useEffect(() => {
		if (!held || revision === undefined) {
			report({ items: [], loading: hold.kind === "loading" });
			return;
		}
		let active = true;
		report({ items: [], loading: true });
		void overlap((ctx) => held.plain.list({ limit: 80 }, ctx)).then((result) => {
			if (!active) return;
			if (result.kind !== "done") {
				report({ items: [], notice: "Could not read checkpoints." });
				return;
			}
			// Omit tool arguments, paths and arbitrary labels; insert only identifiers.
			const items = result.value
				.filter((row) => row.session === session)
				.map((row) => ({
					id: row.id,
					label: `Checkpoint · ${new Date(row.at).toLocaleString()}`,
					hint: `Tree ${row.treeHash.slice(0, 12)} · ${row.id}`,
					text: `Checkpoint ${row.id} (Git tree ${row.treeHash})`,
				}));
			report({ items });
		});
		return () => {
			active = false;
		};
	}, [held, hold.kind, revision, overlap, session, report]);
	return null;
}

function CheckpointsPane({ session }: SidePartProps<undefined>) {
	const hold = useHeld(SessionCheckpoints, { session }, READ_REV);
	const revision = hold.kind === "ready" ? hold.held.data.revision : 0;
	const plain = hold.kind === "ready" ? hold.held.plain : undefined;
	const loadAction = useAction();
	const clearAction = useAction();

	const [rows, setRows] = useState<readonly CheckpointEntry[]>([]);
	const [copiedId, setCopiedId] = useState<string>();

	const reload = useEffectEvent(async () => {
		if (!plain) return;
		const res = await loadAction.run((ctx) => plain.list({ limit: 50 }, ctx));
		if (res.kind === "done") setRows(res.value);
	});

	useEffect(() => {
		if (!plain) return;
		void revision;
		void reload();
	}, [plain, revision]);

	const copyRewind = (entry: CheckpointEntry) => {
		const cmd = `git read-tree --reset -u ${entry.treeHash}`;
		void navigator.clipboard?.writeText(cmd).then(() => {
			setCopiedId(entry.id);
			setTimeout(() => setCopiedId((cur) => (cur === entry.id ? undefined : cur)), 2000);
		});
	};

	const clearAll = async () => {
		if (!plain) return;
		const res = await clearAction.run((ctx) => plain.clear({}, ctx));
		if (res.kind === "done") setRows([]);
	};

	return (
		<div style={{ padding: "12px", display: "grid", gap: "10px" }} data-checkpoints-pane="">
			<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
				<strong style={{ fontSize: "0.95rem" }}>Git Checkpoints</strong>
				{rows.length > 0 ? (
					<Button
						density="compact"
						disabled={clearAction.pending}
						hierarchy="secondary"
						onClick={() => void clearAll()}
						type="button"
					>
						Clear list
					</Button>
				) : null}
			</div>
			<p style={{ margin: 0, fontSize: "0.82rem", color: "var(--muted, #64748b)" }}>
				Side-effect-free git tree snapshots captured automatically before file mutations (zero stash pollution). Ask
				the agent to run <code>checkpoints__rewind</code> with an ID, or copy the git restore command.
			</p>
			{rows.length === 0 ? (
				<div style={{ fontSize: "0.86rem", color: "var(--muted, #64748b)", padding: "8px 0" }}>
					No checkpoints recorded yet in this session.
				</div>
			) : (
				<div style={{ display: "grid", gap: "8px" }}>
					{rows.map((entry) => (
						<div
							key={entry.id}
							style={{
								border: "1px solid var(--border, #e2e8f0)",
								borderRadius: "8px",
								padding: "10px",
								display: "grid",
								gap: "4px",
								fontSize: "0.84rem",
							}}
						>
							<div
								style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}
							>
								<strong>{entry.label || `Before ${entry.triggerTool}`}</strong>
								<span style={{ color: "var(--muted, #64748b)", fontSize: "0.78rem" }}>
									{new Date(entry.at).toLocaleTimeString([], {
										hour: "2-digit",
										minute: "2-digit",
										second: "2-digit",
									})}
								</span>
							</div>
							<div style={{ color: "var(--muted, #64748b)", fontSize: "0.78rem", wordBreak: "break-all" }}>
								Tree <code>{entry.treeHash.slice(0, 10)}</code>
								{entry.headRef ? ` · ${entry.headRef}` : ""} · <code>{entry.folder}</code>
							</div>
							<div style={{ display: "flex", gap: "6px", paddingTop: "4px", flexWrap: "wrap" }}>
								<Button density="compact" hierarchy="secondary" onClick={() => copyRewind(entry)} type="button">
									{copiedId === entry.id ? "Copied git restore" : "Copy git restore"}
								</Button>
								<Button
									density="compact"
									hierarchy="secondary"
									onClick={() =>
										void navigator.clipboard?.writeText(
											`checkpoints__rewind({ checkpointId: "${entry.id}" })`,
										)
									}
									type="button"
								>
									Copy ID
								</Button>
							</div>
						</div>
					))}
				</div>
			)}
			<ErrorLine text={loadAction.error || clearAction.error} />
		</div>
	);
}
