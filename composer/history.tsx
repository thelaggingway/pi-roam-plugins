// Terminal-style composer history (`↑`/`↓` at caret boundary + `Ctrl+R` reverse search).
// Pure browser `localStorage` ring buffer (max 200 entries) — works across native Pi, Home, ACP, and BTW composers.

import { useEffect, useState } from "react";

const STORAGE_KEY = "pi-roam-composer-history-v1";
const MAX_HISTORY = 200;

export function loadHistory(): string[] {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return [];
		const parsed = JSON.parse(raw) as unknown;
		return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
	} catch {
		return [];
	}
}

export function pushHistory(entry: string): string[] {
	const trimmed = entry.trim();
	if (trimmed === "") return loadHistory();
	const current = loadHistory();
	if (current[current.length - 1] === trimmed) return current;
	const next = [...current.filter((item) => item !== trimmed), trimmed].slice(-MAX_HISTORY);
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
	} catch {
		// Ignore storage quota errors in private browsing.
	}
	return next;
}

function setNativeTextareaValue(el: HTMLTextAreaElement, value: string): void {
	const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
	if (setter) setter.call(el, value);
	else el.value = value;
	el.dispatchEvent(new Event("input", { bubbles: true }));
}

function isComposerTextarea(target: EventTarget | null): target is HTMLTextAreaElement {
	if (!(target instanceof HTMLTextAreaElement)) return false;
	if (target.readOnly || target.disabled) return false;
	return Boolean(
		target.closest(
			"[data-composer], [data-coding-start-composer], [data-ascend-acp-composer], [data-ascend-instabox-composer], [data-acp-session-screen]",
		) || target.hasAttribute("data-acp-prompt-input"),
	);
}

function caretOnFirstLine(el: HTMLTextAreaElement): boolean {
	if (el.selectionStart !== el.selectionEnd) return false;
	return !el.value.slice(0, el.selectionStart).includes("\n");
}

function caretOnLastLine(el: HTMLTextAreaElement): boolean {
	if (el.selectionStart !== el.selectionEnd) return false;
	return !el.value.slice(el.selectionEnd).includes("\n");
}

/** Singleton owner id so mounting multiple composers (session + BTW + ACP) never attaches duplicate listeners. */
let activeHistoryBridgeOwner: symbol | null = null;

/** Zero-chrome global listener + `Ctrl+R` reverse-search overlay mounted once across Pi & ACP composers. */
export function ComposerHistoryBridge() {
	const [searchOpen, setSearchOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [selectedIdx, setSelectedIdx] = useState(0);
	const [activeTextarea, setActiveTextarea] = useState<HTMLTextAreaElement | null>(null);
	const [history, setHistory] = useState<string[]>(() => loadHistory());

	useEffect(() => {
		const token = Symbol("composer-history-bridge");
		if (activeHistoryBridgeOwner !== null) return;
		activeHistoryBridgeOwner = token;

		let browseIdx = -1;
		let savedDraft = "";
		let trackedEl: HTMLTextAreaElement | null = null;

		const onKeyDown = (event: KeyboardEvent) => {
			if (!isComposerTextarea(event.target) || event.target.hasAttribute("data-acp-suggesting")) return;
			const el = event.target;

			// Record prompt on plain Enter send
			if (
				event.key === "Enter" &&
				!event.shiftKey &&
				!event.ctrlKey &&
				!event.metaKey &&
				!event.altKey &&
				!event.isComposing
			) {
				if (el.value.trim() !== "") {
					setHistory(pushHistory(el.value));
				}
				browseIdx = -1;
				savedDraft = "";
				trackedEl = null;
				return;
			}

			// Ctrl+R -> reverse incremental history search
			if (event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === "r") {
				event.preventDefault();
				event.stopPropagation();
				setHistory(loadHistory());
				setActiveTextarea(el);
				setQuery("");
				setSelectedIdx(0);
				setSearchOpen(true);
				return;
			}

			// ArrowUp at top line -> previous history entry
			if (event.key === "ArrowUp" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
				if (!caretOnFirstLine(el)) return;
				const items = loadHistory();
				if (items.length === 0) return;
				event.preventDefault();
				if (trackedEl !== el || browseIdx === -1) {
					trackedEl = el;
					savedDraft = el.value;
					browseIdx = items.length - 1;
				} else if (browseIdx > 0) {
					browseIdx -= 1;
				}
				const value = items[browseIdx] ?? savedDraft;
				setNativeTextareaValue(el, value);
				requestAnimationFrame(() => {
					el.selectionStart = value.length;
					el.selectionEnd = value.length;
				});
				return;
			}

			// ArrowDown at bottom line while browsing -> next history entry or restore draft
			if (event.key === "ArrowDown" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
				if (trackedEl !== el || browseIdx === -1 || !caretOnLastLine(el)) return;
				const items = loadHistory();
				event.preventDefault();
				if (browseIdx < items.length - 1) {
					browseIdx += 1;
					const value = items[browseIdx] ?? savedDraft;
					setNativeTextareaValue(el, value);
				} else {
					browseIdx = -1;
					setNativeTextareaValue(el, savedDraft);
				}
			}
		};

		document.addEventListener("keydown", onKeyDown, true);
		return () => {
			document.removeEventListener("keydown", onKeyDown, true);
			if (activeHistoryBridgeOwner === token) activeHistoryBridgeOwner = null;
		};
	}, []);

	if (!searchOpen) return null;

	const q = query.trim().toLowerCase();
	const matches = [...history]
		.reverse()
		.filter((item) => (q === "" ? true : item.toLowerCase().includes(q)))
		.slice(0, 12);

	const apply = (value: string) => {
		setSearchOpen(false);
		if (activeTextarea) {
			setNativeTextareaValue(activeTextarea, value);
			activeTextarea.focus();
			requestAnimationFrame(() => {
				activeTextarea.selectionStart = value.length;
				activeTextarea.selectionEnd = value.length;
			});
		}
	};

	return (
		<div
			data-composer-history-search=""
			onClick={(e) => {
				if (e.target === e.currentTarget) setSearchOpen(false);
			}}
			onKeyDown={(e) => {
				if (e.key === "Escape") setSearchOpen(false);
			}}
			role="dialog"
			style={{
				position: "fixed",
				inset: 0,
				zIndex: 9999,
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				background: "rgba(0, 0, 0, 0.35)",
			}}
		>
			<div
				style={{
					width: "min(560px, 92vw)",
					maxHeight: "70vh",
					display: "flex",
					flexDirection: "column",
					gap: 8,
					padding: 14,
					borderRadius: 12,
					background: "var(--semantic-color-background-surface, #fff)",
					color: "var(--semantic-color-text-primary, #111)",
					border: "1px solid var(--semantic-color-border-subtle, #cbd5e1)",
					boxShadow: "0 16px 40px rgba(0, 0, 0, 0.25)",
				}}
			>
				<div
					style={{
						display: "flex",
						justifyContent: "space-between",
						alignItems: "center",
						fontSize: 12,
						opacity: 0.72,
					}}
				>
					<strong>Prompt History (Ctrl+R)</strong>
					<span>Enter to insert · Esc to close</span>
				</div>
				<input
					aria-label="Search prompt history"
					ref={(el) => {
						if (el && document.activeElement !== el) el.focus();
					}}
					onChange={(e) => {
						setQuery(e.target.value);
						setSelectedIdx(0);
					}}
					onKeyDown={(e) => {
						if (e.key === "Escape") {
							e.preventDefault();
							setSearchOpen(false);
						} else if (e.key === "ArrowDown") {
							e.preventDefault();
							setSelectedIdx((i) => Math.min(i + 1, Math.max(0, matches.length - 1)));
						} else if (e.key === "ArrowUp") {
							e.preventDefault();
							setSelectedIdx((i) => Math.max(0, i - 1));
						} else if (e.key === "Enter" && matches[selectedIdx] !== undefined) {
							e.preventDefault();
							apply(matches[selectedIdx]!);
						}
					}}
					placeholder="Search past prompts…"
					style={{
						padding: "8px 10px",
						borderRadius: 8,
						border: "1px solid var(--semantic-color-border-subtle, #cbd5e1)",
						background: "var(--semantic-color-background-canvas, transparent)",
						color: "inherit",
						font: "inherit",
					}}
					type="text"
					value={query}
				/>
				<div style={{ overflowY: "auto", display: "flex", flexDirection: "column", gap: 4 }}>
					{matches.length === 0 ? (
						<div style={{ padding: 12, fontSize: 13, opacity: 0.65 }}>No matching prompts in history.</div>
					) : (
						matches.map((item, idx) => (
							<button
								key={`${idx}:${item.slice(0, 24)}`}
								onClick={() => apply(item)}
								style={{
									textAlign: "left",
									padding: "8px 10px",
									borderRadius: 8,
									border: "1px solid transparent",
									background:
										idx === selectedIdx ? "var(--ascend-accent-soft, rgba(59,130,246,0.14))" : "transparent",
									color: "inherit",
									font: "500 13px/1.35 inherit",
									cursor: "pointer",
									whiteSpace: "pre-wrap",
									overflow: "hidden",
									display: "-webkit-box",
									WebkitLineClamp: 3,
									WebkitBoxOrient: "vertical",
								}}
								type="button"
							>
								{item}
							</button>
						))
					)}
				</div>
			</div>
		</div>
	);
}
