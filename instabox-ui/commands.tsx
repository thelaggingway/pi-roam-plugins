// Every command of the instabox CLI as a form: the ones it lists, each with its own arguments and flags. What is run
// is shown as the line it is.

import { Button, Input } from "@earendil-works/elanor-react";
import { ErrorLine, SearchField, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useMemo, useState } from "react";
import { type Json, list, record } from "../shared/json.ts";
import { ago, Badge, Card, Empty, type Tone, ui } from "../shared/ui.tsx";
import { useAnswer } from "../shared/use-answer.ts";
import type { Account } from "./app.tsx";
import { GROUPS, groupOf, isSerious, lineOf, needsTerminal, OTHER, wordsOf } from "./cli-help.ts";
import { type CliCommand, type CliRun, Instabox } from "./contract.ts";
import { Check, Field, Sure, Table } from "./parts.tsx";

/** What a command's first argument is called when it is a machine. */
const MACHINE = /^<(id-or-name|sandbox)>/;

/** `machine`: only the commands that take one, filled in with its name. */
export function Commands({ account, machine }: { readonly account: Account; readonly machine?: string }) {
	const { commands } = account.plain;
	const answer = useAnswer(account, "commands", (ctx) => commands({}, ctx));
	const [query, setQuery] = useState("");
	const [picked, setPicked] = useState<string>();
	const all = useMemo(
		() => (answer.value?.commands ?? []).filter(({ takes }) => machine === undefined || MACHINE.test(takes)),
		[answer.value, machine],
	);
	const words = query.toLowerCase().split(/\s+/);
	const found = all.filter((one) => {
		const text = `${one.path.join(" ")} ${one.about}`.toLowerCase();
		return words.every((word) => text.includes(word));
	});
	const shown = all.find((one) => one.path.join(" ") === picked);
	if (answer.value === undefined)
		return answer.error === undefined ? (
			<Empty>Asking the CLI what it can do…</Empty>
		) : (
			<ErrorLine text={answer.error} />
		);
	return (
		<div className={ui.split} data-instabox-commands={all.length}>
			<Card title="Commands">
				<SearchField autoFocus={false} onChange={setQuery} placeholder="Search commands" value={query} />
				<div className={ui.commandList}>
					{[...GROUPS.map(([name]) => name), OTHER].map((group) => {
						const held = found.filter(({ path }) => groupOf(path) === group);
						return held.length === 0 ? null : (
							<section key={group}>
								<h3>{group}</h3>
								{held.map((one) => {
									const name = one.path.join(" ");
									return (
										<button
											aria-current={name === picked}
											className={ui.rowLink}
											data-command={name}
											key={name}
											onClick={() => setPicked(name)}
											type="button"
										>
											{name}
										</button>
									);
								})}
							</section>
						);
					})}
					{found.length === 0 ? <Empty>No command matches.</Empty> : null}
				</div>
				<span className={ui.muted}>{answer.value.version}</span>
			</Card>
			<div className={ui.stack}>
				{shown === undefined ? (
					<Empty>Pick a command. Each is the CLI's own, with all it takes.</Empty>
				) : (
					<Form account={account} command={shown} key={picked} machine={machine} />
				)}
				<Runs account={account} />
			</div>
		</div>
	);
}

const RUNS = ["runs"] as const;
const NO_PARAMS = {};

/** Held here alone: only this redraws as a command prints. */
function Runs({ account }: { readonly account: Account }) {
	const hold = useHeld(Instabox, NO_PARAMS, RUNS);
	return hold.kind !== "ready"
		? null
		: hold.held.data.runs.map((run) => <Run account={account} key={run.run} run={run} />);
}

type Values = Readonly<Record<string, string | boolean>>;

function argvOf(command: CliCommand, values: Values, takes: string): string[] {
	const flags = command.flags.flatMap(({ name, value, many }) => {
		const set = values[name];
		if (value === "") return set === true ? [`--${name}`] : [];
		if (typeof set !== "string" || set.trim() === "") return [];
		return (many ? set.split("\n").filter((line) => line.trim() !== "") : [set.trim()]).flatMap((one) => [
			`--${name}`,
			one,
		]);
	});
	return [...command.path, ...flags, ...wordsOf(takes)];
}

function Form({
	account,
	command,
	machine,
}: {
	readonly account: Account;
	readonly command: CliCommand;
	readonly machine: string | undefined;
}) {
	const { run } = account.plain;
	const action = useAction(account);
	const [takes, setTakes] = useState(machine === undefined ? "" : `${machine} `);
	const [values, setValues] = useState<Values>({});
	const [input, setInput] = useState("");
	const [more, setMore] = useState(false);
	const argv = argvOf(command, values, takes);
	const line = lineOf(argv);
	const missing = /^</.test(command.takes) && takes.trim() === "";
	const reads = /stdin|standard input/.test(command.about + command.flags.map(({ about }) => about).join(" "));
	const send = () => {
		const sent = input;
		// It may be a secret's value: out of the page at once.
		setInput("");
		return action.run((ctx) =>
			run({ argv: command.asks ? withYes(argv) : argv, ...(sent === "" ? {} : { input: sent }) }, ctx),
		);
	};
	const set = (name: string, value: string | boolean) => setValues({ ...values, [name]: value });
	const [summary = "", ...rest] = command.about.split("\n\n");
	return (
		<Card name="command" title={command.path.join(" ")}>
			<p className={ui.prose}>{summary}</p>
			{rest.length === 0 && command.examples.length === 0 ? null : (
				<button aria-expanded={more} className={ui.link} onClick={() => setMore(!more)} type="button">
					{more ? "Less" : "More about it, with examples"}
				</button>
			)}
			{more ? (
				<>
					{rest.map((part) => (
						<p className={ui.prose} key={part}>
							{part}
						</p>
					))}
					<pre className={ui.code}>{command.examples.join("\n")}</pre>
				</>
			) : null}
			<form
				className={ui.form}
				onSubmit={(event) => {
					event.preventDefault();
					if (!missing && !command.asks && !isSerious(command.path) && !needsTerminal(command.path)) void send();
				}}
			>
				{command.takes === "" && !command.usage.endsWith("[flags]") ? null : (
					<Field label={command.takes === "" ? "Arguments" : command.takes} wide>
						<Input
							aria-label="Arguments"
							autoComplete="off"
							onChange={(event) => setTakes(event.currentTarget.value)}
							placeholder={command.takes}
							spellCheck={false}
							value={takes}
						/>
					</Field>
				)}
				{command.flags.map(({ name, value, about, many }) =>
					value === "" ? (
						<div className={ui.flag} key={name} title={about}>
							<Check checked={values[name] === true} label={name} onChange={(on) => set(name, on)} />
							<span className={ui.muted}>{about}</span>
						</div>
					) : (
						<div className={ui.flag} key={name} title={about}>
							<Field label={many ? `${name}, one a line` : name}>
								{many ? (
									<textarea
										aria-label={name}
										className={ui.area}
										onChange={(event) => set(name, event.currentTarget.value)}
										rows={1}
										value={String(values[name] ?? "")}
									/>
								) : (
									<Input
										aria-label={name}
										onChange={(event) => set(name, event.currentTarget.value)}
										placeholder={value}
										value={String(values[name] ?? "")}
									/>
								)}
							</Field>
							<span className={ui.muted}>{about}</span>
						</div>
					),
				)}
				{reads ? (
					<Field label="Input it reads (stdin): not shown again" wide>
						<textarea
							aria-label="Input"
							autoComplete="off"
							className={ui.area}
							onChange={(event) => setInput(event.currentTarget.value)}
							rows={2}
							spellCheck={false}
							value={input}
						/>
					</Field>
				) : null}
			</form>
			<pre className={ui.code} data-instabox-line="">
				{line}
			</pre>
			<div className={ui.actions}>
				{needsTerminal(command.path) ? (
					<>
						<Button hierarchy="secondary" onClick={() => void navigator.clipboard.writeText(line)}>
							Copy
						</Button>
						<span className={ui.muted}>
							{command.path[0] === "login"
								? "Sign in at the top of this page."
								: "It needs a terminal of its own: run it there."}
						</span>
					</>
				) : command.asks || isSerious(command.path) ? (
					<Sure ask="Run this line?" disabled={missing || action.pending} label="Run" onYes={send} yes="Run it" />
				) : (
					<Button disabled={missing} onClick={send} pending={action.pending}>
						Run
					</Button>
				)}
			</div>
			<ErrorLine text={action.error} />
		</Card>
	);
}

/** The person said yes on the page; before a `--`, which ends the CLI's own flags. */
function withYes(argv: readonly string[]): string[] {
	const end = argv.indexOf("--");
	return end < 0 ? [...argv, "--yes"] : [...argv.slice(0, end), "--yes", ...argv.slice(end)];
}

const TONES: Readonly<Record<CliRun["state"], Tone>> = {
	running: "busy",
	done: "good",
	failed: "bad",
	stopped: "rest",
};
const WORDS: Readonly<Record<CliRun["state"], string>> = {
	running: "Running",
	done: "Done",
	failed: "Failed",
	stopped: "Stopped",
};

function Run({
	account,
	run: { run, line, state, code, out, at },
}: {
	readonly account: Account;
	readonly run: CliRun;
}) {
	const { stopRun } = account.plain;
	const action = useAction(account);
	const [raw, setRaw] = useState(false);
	const rows = useMemo(() => (state === "running" ? undefined : rowsIn(out)), [out, state]);
	return (
		<div className={ui.card} data-instabox-run={state}>
			<div className={ui.cardHead}>
				<code className={ui.line}>{line}</code>
				<span className={ui.actions}>
					<Badge tone={TONES[state]}>
						{WORDS[state]}
						{state === "failed" && code !== null ? ` (${code})` : ""}
					</Badge>
					<span className={ui.muted}>{ago(new Date(at).toISOString())}</span>
					{state === "running" ? (
						<Button
							density="compact"
							hierarchy="secondary"
							onClick={() => action.run((ctx) => stopRun({ run }, ctx))}
						>
							Stop
						</Button>
					) : null}
					{rows === undefined ? null : (
						<button className={ui.link} onClick={() => setRaw(!raw)} type="button">
							{raw ? "Table" : "Raw"}
						</button>
					)}
				</span>
			</div>
			{rows === undefined || raw ? (
				<pre className={`${ui.code} ${ui.output}`}>
					{out === "" ? (state === "running" ? "…" : "It printed nothing.") : linked(out)}
				</pre>
			) : (
				<Table
					columns={rows.columns}
					name="run"
					none="Nothing."
					rows={rows.rows.map((row, place) => [
						String(place),
						...rows.columns.map((column) => String(row[column] ?? "–").slice(0, 80)),
					])}
				/>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}

const COLUMNS_MAX = 7;

/** A list in the CLI's JSON as rows: bare, or the one list of an object. */
function rowsIn(out: string): { readonly columns: string[]; readonly rows: readonly Json[] } | undefined {
	let value: unknown;
	try {
		value = JSON.parse(out);
	} catch {
		return undefined;
	}
	const lists = Array.isArray(value) ? [value] : Object.values(record(value)).filter(Array.isArray);
	if (lists.length !== 1) return undefined;
	const rows = list(lists[0]);
	const plain = (one: unknown) => typeof one === "string" || typeof one === "number" || typeof one === "boolean";
	const columns = [...new Set(rows.flatMap((row) => Object.keys(row).filter((key) => plain(row[key]))))];
	return rows.length === 0 || columns.length === 0 ? undefined : { columns: columns.slice(0, COLUMNS_MAX), rows };
}

/** `out` with its web addresses to press: a checkout page, a published port. */
function linked(out: string): ReactNode[] {
	return out.split(/(https:\/\/[^\s"'<>]+)/).map((part, at) =>
		at % 2 === 0 ? (
			part
		) : (
			// biome-ignore lint/suspicious/noArrayIndexKey: the parts are the text's, in its order.
			<a className={ui.link} href={part} key={at} rel="noreferrer" target="_blank">
				{part}
			</a>
		),
	);
}
