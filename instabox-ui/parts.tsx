// What the app's tabs are made of: a read and a change of the API by name, a table, a confirmation in place, and a
// credential shown once.

import { Button } from "@earendil-works/elanor-react";
import { ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import { type Json, record } from "../shared/json.ts";
import { Empty, ui } from "../shared/ui.tsx";
import { type Answer, useAnswer } from "../shared/use-answer.ts";
import type { Account } from "./app.tsx";
import type { ChangeName, Read } from "./operations.ts";

type Params = Readonly<Record<string, string>>;

/** One of the API's reads; asked again when its name or parameters change. `params` undefined: not asked. */
export function useRead(
	account: Account,
	name: Read,
	params: Params | undefined,
	options: { readonly query?: Params; readonly everyMs?: number } = {},
): Answer<Json> {
	const { read } = account.plain;
	const { query, everyMs } = options;
	return useAnswer(
		account,
		params === undefined ? undefined : JSON.stringify([name, params, query]),
		async (ctx) =>
			record((await read({ name, params: params ?? {}, ...(query === undefined ? {} : { query }) }, ctx)).answer),
		everyMs,
	);
}

export type Change = {
	/** The answer, or `undefined` where it failed; `error` then says why. */
	readonly run: (name: ChangeName, params: Params, body?: unknown, confirm?: string) => Promise<Json | undefined>;
	readonly pending: boolean;
	readonly error: string | undefined;
};

/** The API's changes, one at a time. */
export function useChange(account: Account): Change {
	const { change } = account.plain;
	const action = useAction(account);
	return {
		run: async (name, params, body, confirm) => {
			const result = await action.run((ctx) =>
				change(
					{
						name,
						params,
						...(body === undefined ? {} : { body }),
						...(confirm === undefined ? {} : { confirm }),
					},
					ctx,
				),
			);
			return result.kind === "done" ? record(result.value.answer) : undefined;
		},
		pending: action.pending,
		error: action.error,
	};
}

export type Column = string | { readonly number: string };

/** A table by name (`data-instabox-table`); `none` where it has no row. */
export function Table({
	name,
	columns,
	rows,
	none,
}: {
	readonly name: string;
	readonly columns: readonly Column[];
	readonly rows: readonly (readonly [key: string, ...cells: ReactNode[]])[] | undefined;
	readonly none: ReactNode;
}) {
	if (rows === undefined) return null;
	if (rows.length === 0) return <Empty>{none}</Empty>;
	const numeric = columns.map((column) => typeof column !== "string");
	return (
		<div className={ui.tableWrap}>
			<table className={ui.table} data-instabox-table={name}>
				<thead>
					<tr>
						{columns.map((column, at) => (
							<th
								data-number={numeric[at] ? "" : undefined}
								key={typeof column === "string" ? column : column.number}
							>
								{typeof column === "string" ? column : column.number}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map(([key, ...cells]) => (
						<tr data-row={key} key={key}>
							{cells.map((cell, at) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: a cell is its column's.
								<td data-number={numeric[at] ? "" : undefined} key={at}>
									{cell}
								</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

/** A press that destroys something: it asks once more in its place, naming what goes. */
export function Sure({
	label,
	ask,
	yes = label,
	onYes,
	disabled,
}: {
	readonly label: string;
	readonly ask: string;
	readonly yes?: string;
	readonly onYes: () => unknown;
	readonly disabled?: boolean;
}) {
	const [asked, setAsked] = useState(false);
	if (!asked)
		return (
			<Button
				density="compact"
				disabled={disabled}
				hierarchy="tertiary"
				onClick={() => setAsked(true)}
				semantic="negative"
			>
				{label}
			</Button>
		);
	return (
		<span className={ui.actions} data-instabox-sure="">
			<span>{ask}</span>
			<Button
				density="compact"
				disabled={disabled}
				onClick={() => {
					setAsked(false);
					onYes();
				}}
				semantic="negative"
			>
				{yes}
			</Button>
			<Button density="compact" hierarchy="tertiary" onClick={() => setAsked(false)}>
				Keep
			</Button>
		</span>
	);
}

/** A credential the API shows this once: hidden until asked for, gone from the page when put away. */
export function Once({
	label,
	value,
	onClose,
}: {
	readonly label: string;
	readonly value: string;
	readonly onClose: () => void;
}) {
	const [shown, setShown] = useState(false);
	const [copied, setCopied] = useState(false);
	return (
		<div className={ui.banner} data-instabox-once="">
			<div style={{ minInlineSize: 0, flex: "1 1 260px" }}>
				<strong>{label}.</strong> It is shown this once.
				<pre className={ui.code} style={{ marginBlockStart: 6 }}>
					{shown ? value : "•".repeat(Math.min(value.length, 40))}
				</pre>
			</div>
			<span className={ui.actions}>
				<Button density="compact" hierarchy="secondary" onClick={() => setShown(!shown)}>
					{shown ? "Hide" : "Show"}
				</Button>
				<Button
					density="compact"
					hierarchy="secondary"
					onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}
				>
					{copied ? "Copied" : "Copy"}
				</Button>
				<Button density="compact" hierarchy="tertiary" onClick={onClose}>
					Done
				</Button>
			</span>
		</div>
	);
}

export function Field({
	label,
	children,
	wide,
}: {
	readonly label: string;
	readonly children: ReactNode;
	readonly wide?: boolean;
}) {
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: its control is the child.
		<label className={ui.field} style={wide === true ? { flexBasis: "100%" } : undefined}>
			<span>{label}</span>
			{children}
		</label>
	);
}

export function Check({
	label,
	checked,
	onChange,
	disabled,
}: {
	readonly label: ReactNode;
	readonly checked: boolean;
	readonly onChange: (checked: boolean) => void;
	readonly disabled?: boolean;
}) {
	return (
		<label className={ui.check}>
			<input
				checked={checked}
				disabled={disabled}
				onChange={(event) => onChange(event.currentTarget.checked)}
				type="checkbox"
			/>
			<span>{label}</span>
		</label>
	);
}

export function Errors({ of }: { readonly of: readonly { readonly error: string | undefined }[] }) {
	return <ErrorLine text={of.find(({ error }) => error !== undefined)?.error} />;
}
