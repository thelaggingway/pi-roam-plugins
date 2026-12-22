// Work inside a machine: run a command, what ran before, its processes and how full its disks are.

import { Button, Input } from "@earendil-works/elanor-react";
import { useState } from "react";
import { type Json, list, number, text } from "../shared/json.ts";
import { ago, Badge, bytes, Card, Empty, ui } from "../shared/ui.tsx";
import type { Account } from "./app.tsx";
import type { Machine } from "./contract.ts";
import { Errors, Field, Table, useChange, useRead } from "./parts.tsx";

type Props = { readonly account: Account; readonly machine: Machine };

const NOT_RUNNING = "The machine isn't running. This would resume it, so it waits until you do.";

export function RunView({ account, machine: { id, lifecycle, user } }: Props) {
	const history = useRead(account, "machine.history", { machine: id }, { query: { limit: "30" } });
	const exec = useChange(account);
	const [command, setCommand] = useState("");
	const [folder, setFolder] = useState("");
	const [limit, setLimit] = useState("60");
	const [ran, setRan] = useState<{ readonly command: string; readonly answer: Json }>();
	const [open, setOpen] = useState<string>();
	const output = useRead(account, "machine.output", open === undefined ? undefined : { machine: id, command: open });
	const run = async () => {
		const answer = await exec.run(
			"machine.exec",
			{ machine: id },
			{ cmd: command, timeoutSeconds: Number(limit), ...(folder.trim() === "" ? {} : { cwd: folder.trim() }) },
		);
		if (answer === undefined) return;
		setRan({ command, answer });
		setCommand("");
		history.again();
	};
	return (
		<>
			{lifecycle !== "running" ? (
				<Empty>{NOT_RUNNING}</Empty>
			) : (
				<Card name="run" title="Run a command">
					<form
						className={ui.form}
						onSubmit={(event) => {
							event.preventDefault();
							void run();
						}}
					>
						<Field label={`In bash, as ${user || "the machine's user"}`} wide>
							<Input
								aria-label="Command"
								autoComplete="off"
								onChange={(event) => setCommand(event.currentTarget.value)}
								placeholder="git -C /data/workspace status"
								spellCheck={false}
								value={command}
							/>
						</Field>
						<Field label="Folder">
							<Input
								aria-label="Folder"
								onChange={(event) => setFolder(event.currentTarget.value)}
								placeholder="Its home"
								value={folder}
							/>
						</Field>
						<Field label="Stops after">
							<select
								className={ui.select}
								onChange={(event) => setLimit(event.currentTarget.value)}
								value={limit}
							>
								<option value="10">10 seconds</option>
								<option value="60">1 minute</option>
								<option value="120">2 minutes</option>
							</select>
						</Field>
						<Button disabled={command.trim() === ""} pending={exec.pending} type="submit">
							Run
						</Button>
					</form>
					<Errors of={[exec]} />
					{ran === undefined ? null : <Output answer={ran.answer} command={ran.command} />}
				</Card>
			)}
			<Card title="Commands that ran">
				<Errors of={[history, output]} />
				<Table
					columns={["Command", "Result", { number: "Took" }, "When"]}
					name="history"
					none="No command was run through the API yet."
					rows={
						history.value === undefined
							? undefined
							: list(history.value.commands).map((one) => [
									text(one.id),
									<button
										className={ui.link}
										key="open"
										onClick={() => setOpen(open === one.id ? undefined : text(one.id))}
										type="button"
									>
										<code>{text(one.command).slice(0, 90)}</code>
									</button>,
									<Result json={one} key="result" />,
									`${(number(one.durationMs) / 1000).toFixed(1)} s`,
									<span className={ui.muted} key="at">
										{ago(text(one.startedAt))}
									</span>,
								])
					}
				/>
				{open === undefined || output.value === undefined ? null : (
					<Output answer={output.value} command={text(output.value.command)} />
				)}
			</Card>
		</>
	);
}

function Result({ json }: { readonly json: Json }) {
	const code = number(json.exitCode);
	return (
		<Badge tone={json.timedOut === true || code !== 0 ? "bad" : "good"}>
			{json.timedOut === true ? "Ran out of time" : code === 0 ? "Done" : `Exit ${code}`}
		</Badge>
	);
}

function Output({ command, answer }: { readonly command: string; readonly answer: Json }) {
	const said = [text(answer.stdout), text(answer.stderr)].filter((part) => part !== "").join("\n");
	return (
		<div data-instabox-output="">
			<div className={ui.cardHead}>
				<code>{command}</code>
				<Result json={answer} />
			</div>
			<pre className={`${ui.code} ${ui.output}`}>{said || "It printed nothing."}</pre>
			{answer.truncated === true || answer.outputTruncated === true ? (
				<p className={ui.muted}>Only part of its output was kept.</p>
			) : null}
		</div>
	);
}

export function ProcessesView({ account, machine: { id, lifecycle } }: Props) {
	const running = lifecycle === "running";
	const params = running ? { machine: id } : undefined;
	const disk = useRead(account, "machine.disk", params);
	const processes = useRead(account, "machine.processes", params, { everyMs: 10_000 });
	if (!running) return <Empty>{NOT_RUNNING}</Empty>;
	const elapsed = (seconds: number) =>
		seconds < 3600 ? `${Math.floor(seconds / 60)} min` : `${Math.floor(seconds / 3600)} h`;
	return (
		<>
			<Errors of={[disk, processes]} />
			<Card name="disk" title="Disks">
				{list(disk.value?.filesystems).map((one) => (
					<div key={text(one.mount)}>
						<div className={ui.cardHead}>
							<span>
								<code>{text(one.mount)}</code>{" "}
								<span className={ui.muted}>
									{bytes(number(one.usedBytes))} of {bytes(number(one.sizeBytes))}
								</span>
							</span>
							<Badge tone={one.level === "ok" ? "good" : one.level === "high" ? "warn" : "bad"}>
								{Math.round(number(one.usedPct))}%
							</Badge>
						</div>
						<span className={ui.barTrack}>
							<span style={{ inlineSize: `${number(one.usedPct)}%` }} />
						</span>
					</div>
				))}
			</Card>
			<Table
				columns={[{ number: "PID" }, "Command", "User", { number: "CPU" }, { number: "Memory" }, "Running for"]}
				name="processes"
				none="No processes."
				rows={
					processes.value === undefined
						? undefined
						: list(processes.value.processes)
								.toSorted((a, b) => number(b.cpuPercent) - number(a.cpuPercent))
								.slice(0, 60)
								.map((one) => [
									String(one.pid),
									number(one.pid),
									<code key="command">{text(one.command).slice(0, 110)}</code>,
									text(one.user),
									`${number(one.cpuPercent).toFixed(1)}%`,
									`${number(one.memPercent).toFixed(1)}%`,
									elapsed(number(one.elapsedSeconds)),
								])
				}
			/>
		</>
	);
}
