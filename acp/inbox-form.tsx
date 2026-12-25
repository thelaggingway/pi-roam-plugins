// Native Pi Roam Inbox form for `AcpApprovalRequest`: shown in the person's Inbox (and in any request sheet/card).
// - Renders the exact permission options or elicitation fields from the checked request input.
// - Answers through the request's own `answer`/`decline`; the server re-checks authorization and the exact live ACP
//   prompt identity on commit, so a stale card or sheet cannot approve or cancel anything.
// - No auto-approval: the person must pick an explicit permission option or submit/decline the form.
// - Offers safe navigation to the actual ACP session page for review.

import { Button, Stack, Text } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import { type RequestFormProps, useLinks } from "@earendil-works/pi-roam/v1/web";
import { useId, useState } from "react";
import type { AcpApprovalAnswer, AcpApprovalInput } from "./inbox.ts";
import styles from "./web.module.css";

type Props = RequestFormProps<Static<typeof AcpApprovalInput>, Static<typeof AcpApprovalAnswer>>;

/** The Inbox row/sheet/card form for a pending ACP permission or elicitation request. */
export function AcpApprovalForm({
	request,
	input,
	compact,
	status,
	mine,
	draft,
	setDraft,
	canAnswer,
	answer,
	decline,
	refreshing,
	pending,
	failed,
	openSheet,
}: Props) {
	const links = useLinks();
	const [optionId, setOptionId] = useState<string>("");
	const [freeAnswer, setFreeAnswer] = useState<string>("");
	const [invalid, setInvalid] = useState(false);
	const groupId = useId();
	const sessionHref = links.href({
		kind: "thing",
		workspace: input.workspace as never,
		thing: input.session as never,
	});

	const shown = status === "open";
	const actionsEnabled = canAnswer && !pending && !refreshing && shown;
	const isPermission = input.kind === "permission";
	// Restored draft fields (narrow the stored draft to this request's answer shape).
	const draftFields =
		draft !== undefined && draft.content !== undefined
			? (draft.content as Record<string, string | boolean | number>)
			: {};
	const [edited, setEdited] = useState<Record<string, string | boolean | number>>({});
	const fields: Record<string, string | boolean | number> = { ...draftFields, ...edited };
	const setField = (name: string, value: string | boolean | number) => {
		setInvalid(false);
		const next: Record<string, string | boolean | number> = { ...fields, [name]: value };
		setEdited((prev) => ({ ...prev, [name]: value }));
		setDraft({
			action: isPermission ? "selected" : "accept",
			...(isPermission ? { optionId } : {}),
			content: next,
		});
	};

	if (!compact && !refreshing && status === "resolved" && mine) {
		return (
			<Stack align="stretch" gap="small" data-acp-inbox-resolved={request}>
				<Text>
					<strong>Answered:</strong> {describeAnswer(input, mine)}
				</Text>
			</Stack>
		);
	}
	if (!canAnswer && !refreshing && status !== "open" && status !== "resolved") return null;

	const submitPermission = (chosenOptionId: string) => {
		if (!actionsEnabled) return;
		if (chosenOptionId === "" || !input.options.some((o) => o.optionId === chosenOptionId)) {
			setInvalid(true);
			return;
		}
		setOptionId(chosenOptionId);
		void answer({
			action: "selected",
			optionId: chosenOptionId,
			...(freeAnswer.trim() !== "" ? { answer: freeAnswer.trim() } : {}),
		});
	};
	const cancelPermission = () => {
		if (!actionsEnabled) return;
		void answer({ action: "cancelled" });
	};
	const submitElicitation = () => {
		if (!actionsEnabled) return;
		const content: Record<string, string | boolean | number> = {};
		for (const field of input.fields) {
			const value = fields[field.name];
			if (value === undefined || value === "") {
				if (field.required) {
					setInvalid(true);
					return;
				}
				continue;
			}
			content[field.name] = value;
			const other = fields[`${field.name}_other`];
			if (field.allowOther && typeof other === "string" && other.trim() !== "") {
				content[`${field.name}_other`] = other.trim();
			}
		}
		void answer({ action: "accept", content });
	};
	const declineElicitation = (action: "decline" | "cancel") => {
		if (!actionsEnabled) return;
		void answer({ action });
	};

	// Compact view (Inbox row/card): short summary + actions that fit; the full sheet shows the form.
	if (compact) {
		return (
			<Stack align="stretch" gap="small" data-acp-inbox-compact={request} data-acp-inbox-kind={input.kind}>
				<div className={styles.inboxHeader}>
					<Text>
						<strong>{input.sessionName || "ACP session"}</strong>
					</Text>
					<a
						className={styles.inboxLink}
						data-acp-inbox-open-session=""
						href={sessionHref}
						onClick={(event) => {
							if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
							event.preventDefault();
							links.open({ kind: "thing", workspace: input.workspace as never, thing: input.session as never });
						}}
					>
						Review in ACP session
					</a>
				</div>
				<Text>
					{isPermission
						? `${input.isInteraction ? "Agent question" : "Permission"}: ${input.title || "Untitled"}`
						: `Input requested: ${input.message || "ACP elicitation"}`}
				</Text>
				<div className={styles.row}>
					<Button data-acp-inbox-open-sheet="" disabled={!canAnswer || pending || refreshing} onClick={openSheet}>
						Review and answer…
					</Button>
				</div>
			</Stack>
		);
	}

	return (
		<Stack align="stretch" gap="small" data-acp-inbox-form={request} data-acp-inbox-kind={input.kind}>
			<div className={styles.inboxHeader} data-acp-inbox-session={input.session}>
				<Text>
					<strong>{input.sessionName || "ACP session"}</strong> · {input.harness}
				</Text>
				<a
					className={styles.inboxLink}
					data-acp-inbox-open-session=""
					href={sessionHref}
					onClick={(event) => {
						if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
						event.preventDefault();
						links.open({ kind: "thing", workspace: input.workspace as never, thing: input.session as never });
					}}
				>
					Review in ACP session
				</a>
			</div>

			{isPermission ? (
				<>
					<Text>
						<strong>{input.isInteraction ? "Agent question:" : "Permission required:"}</strong>{" "}
						{input.title || "Untitled"}
					</Text>
					{input.description ? (
						<pre className={styles.diffBlock} data-acp-inbox-description="">
							{input.description}
						</pre>
					) : null}
					{input.options.length > 0 ? (
						<fieldset aria-label={groupId} className={styles.inboxOptions} data-acp-inbox-options="">
							{input.options.map((opt) => (
								<Button
									data-acp-inbox-option={opt.optionId}
									disabled={!actionsEnabled}
									key={opt.optionId}
									onClick={() => submitPermission(opt.optionId)}
									pending={pending && optionId === opt.optionId}
								>
									{opt.name || opt.optionId}
								</Button>
							))}
						</fieldset>
					) : (
						<Text className={styles.muted}>This permission prompt offers no options.</Text>
					)}
					{input.isInteraction ? (
						<label className={styles.fieldLabel}>
							Custom answer (optional)
							<input
								aria-label="Custom answer"
								className={styles.input}
								data-acp-inbox-answer=""
								disabled={!actionsEnabled}
								onChange={(e) => setFreeAnswer(e.target.value)}
								placeholder="Optional custom answer"
								type="text"
								value={freeAnswer}
							/>
						</label>
					) : null}
					<div className={styles.row}>
						<Button
							data-acp-inbox-cancel=""
							disabled={!actionsEnabled}
							onClick={cancelPermission}
							pending={pending}
						>
							Deny / Cancel
						</Button>
					</div>
				</>
			) : (
				<>
					<Text>
						<strong>Input requested:</strong> {input.message || "ACP elicitation"}
					</Text>
					{input.fields.map((field) => {
						const fieldId = `acp-inbox-field-${request}-${field.name}`;
						const value = fields[field.name];
						return (
							<div key={field.name}>
								<label className={styles.fieldLabel} htmlFor={fieldId}>
									{field.label}
									{field.required ? " *" : ""}
								</label>
								{field.type === "enum" ? (
									<select
										className={styles.select}
										data-acp-inbox-field={field.name}
										disabled={!actionsEnabled}
										id={fieldId}
										onChange={(e) => setField(field.name, e.target.value)}
										value={String(value ?? field.options[0] ?? "")}
									>
										{field.options.map((opt) => (
											<option key={opt} value={opt}>
												{opt}
											</option>
										))}
									</select>
								) : field.type === "boolean" ? (
									<input
										checked={Boolean(value)}
										data-acp-inbox-field={field.name}
										disabled={!actionsEnabled}
										id={fieldId}
										onChange={(e) => setField(field.name, e.target.checked)}
										type="checkbox"
									/>
								) : (
									<input
										className={styles.input}
										data-acp-inbox-field={field.name}
										disabled={!actionsEnabled}
										id={fieldId}
										onChange={(e) =>
											setField(field.name, field.type === "number" ? Number(e.target.value) : e.target.value)
										}
										required={field.required}
										type={field.type === "number" ? "number" : "text"}
										value={String(value ?? "")}
									/>
								)}
								{field.allowOther ? (
									<input
										aria-label={`${field.label} (other)`}
										className={styles.input}
										data-acp-inbox-field={`${field.name}_other`}
										disabled={!actionsEnabled}
										onChange={(e) => setField(`${field.name}_other`, e.target.value)}
										placeholder="Other (specify)…"
										type="text"
										value={String(fields[`${field.name}_other`] ?? "")}
									/>
								) : null}
							</div>
						);
					})}
					<div className={styles.row}>
						<Button
							data-acp-inbox-elicit-submit=""
							disabled={!actionsEnabled}
							onClick={submitElicitation}
							pending={pending}
						>
							Submit
						</Button>
						<Button
							data-acp-inbox-elicit-decline=""
							disabled={!actionsEnabled}
							onClick={() => declineElicitation("decline")}
							pending={pending}
						>
							Decline
						</Button>
						<Button
							data-acp-inbox-elicit-cancel=""
							disabled={!actionsEnabled}
							onClick={() => declineElicitation("cancel")}
							pending={pending}
						>
							Cancel
						</Button>
					</div>
				</>
			)}
			{invalid || failed ? (
				<Text className={styles.badgeError} data-acp-inbox-error="">
					{invalid
						? "Choose a valid option or fill the required fields."
						: "The answer could not be applied. It may be stale; refresh the Inbox or check the ACP session."}
				</Text>
			) : null}
			<div className={styles.row}>
				<Button
					data-acp-inbox-decline=""
					disabled={!actionsEnabled}
					hierarchy="tertiary"
					onClick={() => void decline("Declined in Inbox")}
					pending={pending}
				>
					Decline request
				</Button>
			</div>
		</Stack>
	);
}

function describeAnswer(input: Static<typeof AcpApprovalInput>, mine: Static<typeof AcpApprovalAnswer>): string {
	if (input.kind === "permission") {
		if (mine.action === "cancelled") return "Denied / cancelled";
		const option = input.options.find((o) => o.optionId === mine.optionId);
		return `${option?.name ?? mine.optionId ?? "Selected"}${mine.answer ? ` — ${mine.answer}` : ""}`;
	}
	if (mine.action !== "accept") return mine.action === "decline" ? "Declined" : "Cancelled";
	const pairs = Object.entries(mine.content ?? {}).map(([key, value]) => `${key}: ${String(value)}`);
	return pairs.length > 0 ? pairs.join(", ") : "Accepted";
}
