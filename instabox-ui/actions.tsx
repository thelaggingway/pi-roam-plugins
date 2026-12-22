// What a machine can be told, as buttons: each its own action, a delete asked for by typing the machine's name.

import { Button, Input } from "@earendil-works/elanor-react";
import { ErrorLine, SheetFrame, useAction, useSheet } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { ui } from "../shared/ui.tsx";
import type { Account } from "./app.tsx";
import type { Action, Machine } from "./contract.ts";

const LABELS: Readonly<Record<Action, string>> = {
	start: "Start",
	resume: "Resume",
	suspend: "Pause",
	stop: "Stop",
	delete: "Delete",
};

/** What `machine` can be told in its state; the one Pi runs on only what keeps it up. */
export function actionsOf({ lifecycle, pausable, self }: Machine): readonly Action[] {
	switch (lifecycle) {
		case "running":
			return self ? [] : pausable ? ["suspend", "stop", "delete"] : ["stop", "delete"];
		case "paused":
			return ["resume", "delete"];
		case "stopped":
		case "error":
			return ["start", "delete"];
		case "changing":
			return [];
	}
}

export function Actions({
	account,
	machine,
	onDone,
}: {
	readonly account: Account;
	readonly machine: Machine;
	readonly onDone: (action: Action) => void;
}) {
	const { act } = account.plain;
	const action = useAction(account);
	const sheet = useSheet();
	const offered = actionsOf(machine);
	const run = async (what: Action) => {
		const result = await action.run((ctx) => act({ machine: machine.id, action: what }, ctx));
		if (result.kind === "done") onDone(what);
	};
	if (offered.length === 0)
		return <span className={ui.muted}>{machine.self ? "Pi runs here" : `${machine.state}…`}</span>;
	return (
		<span className={ui.actions}>
			{offered.map((what) => (
				<Button
					data-instabox-action={what}
					density="compact"
					disabled={action.pending}
					hierarchy={what === "delete" ? "tertiary" : "secondary"}
					key={what}
					onClick={() => (what === "delete" ? sheet.open("delete") : void run(what))}
					semantic={what === "delete" ? "negative" : "neutral"}
				>
					{LABELS[what]}
				</Button>
			))}
			<ErrorLine text={action.error} />
			{sheet.isOpen("delete") ? (
				<DeleteSheet
					account={account}
					machine={machine}
					onClose={sheet.close}
					onDeleted={() => {
						sheet.close();
						onDone("delete");
					}}
				/>
			) : null}
		</span>
	);
}

const TOGETHER = ["start", "resume", "suspend", "stop"] as const;

/** What the marked machines can be told at once: each action goes to those it fits. Deleting stays one at a time. */
export function Bulk({
	account,
	machines,
	onClear,
	again,
}: {
	readonly account: Account;
	readonly machines: readonly Machine[];
	readonly onClear: () => void;
	readonly again: () => void;
}) {
	const { act } = account.plain;
	const action = useAction(account);
	const [refused, setRefused] = useState<string>();
	if (machines.length === 0) return null;
	const run = async (what: Action, on: readonly Machine[]) => {
		const result = await action.run((ctx) =>
			Promise.allSettled(on.map(({ id }) => act({ machine: id, action: what }, ctx))),
		);
		if (result.kind !== "done") return;
		const failed = on.filter((_, at) => result.value[at]?.status === "rejected");
		setRefused(failed.length === 0 ? undefined : `Refused for ${failed.map(({ name }) => name).join(", ")}.`);
		if (failed.length === 0) onClear();
		again();
	};
	return (
		<div className={ui.banner} data-instabox-bulk="">
			<span>
				{machines.length} marked: {machines.map(({ name }) => name).join(", ")}
			</span>
			<span className={ui.actions}>
				{TOGETHER.map((what) => {
					const fits = machines.filter((machine) => actionsOf(machine).includes(what));
					return fits.length === 0 ? null : (
						<Button
							density="compact"
							disabled={action.pending}
							hierarchy="secondary"
							key={what}
							onClick={() => run(what, fits)}
						>
							{LABELS[what]} {fits.length}
						</Button>
					);
				})}
				<Button density="compact" hierarchy="tertiary" onClick={onClear}>
					Clear
				</Button>
			</span>
			<ErrorLine text={refused ?? action.error} />
		</div>
	);
}

function DeleteSheet({
	account,
	machine: { id, name },
	onClose,
	onDeleted,
}: {
	readonly account: Account;
	readonly machine: Machine;
	readonly onClose: () => void;
	readonly onDeleted: () => void;
}) {
	const { act } = account.plain;
	const action = useAction(account);
	const [typed, setTyped] = useState("");
	const remove = async () => {
		const result = await action.run((ctx) => act({ machine: id, action: "delete", confirm: id }, ctx));
		if (result.kind === "done") onDeleted();
	};
	return (
		<SheetFrame onClose={onClose} title={`Delete ${name}?`}>
			<div className={ui.card} data-instabox-confirm="">
				<p style={{ margin: 0 }}>
					Its disks go with it. Snapshots taken of it stay. Type <strong>{name}</strong> to delete it.
				</p>
				<Input
					aria-label="The machine's name"
					onChange={(event) => setTyped(event.currentTarget.value)}
					value={typed}
				/>
				<ErrorLine text={action.error} />
				<div className={ui.actions}>
					<Button hierarchy="secondary" onClick={onClose}>
						Cancel
					</Button>
					<Button disabled={typed !== name} onClick={remove} pending={action.pending} semantic="negative">
						Delete machine
					</Button>
				</div>
			</div>
		</SheetFrame>
	);
}
