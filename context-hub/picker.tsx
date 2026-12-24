import { BACKGROUND_CONTEXT, type JsonValue } from "@earendil-works/pi-roam/v1";
import { useMessageText, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { type Found, type MentionTypeEntry, MentionTypes } from "@earendil-works/pi-roam/v1/web/mentions";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { categories, ranked, remember } from "./catalog.ts";
import type { BrowseProps, ContextProvider } from "./contract.web.ts";
import styles from "./picker.module.css";
import { Feed, useProviders, useReports } from "./sources.tsx";
import { Library } from "./state.ts";

type Options = BrowseProps & { native?: ComposerButtonProps };
export function NativeButton(props: ComposerButtonProps) {
	const { workspace, session } = props.where;
	return (
		<BrowserButton
			key={workspace}
			surface={session ? "session" : "home"}
			workspace={workspace}
			session={session}
			conversation={props.where.conversation}
			native={props}
			insert={(text) => {
				props.insert(`${text} `);
				props.focus();
			}}
		/>
	);
}
export function BrowserButton(props: Options) {
	const [open, set] = useState(false);
	return (
		<>
			<button
				type="button"
				className={styles.trigger}
				data-context-browse=""
				aria-haspopup="dialog"
				aria-label="Browse context"
				title="Browse context"
				onClick={() => set(true)}
			>
				@ Context
			</button>
			{open && <Picker {...props} close={() => set(false)} />}
		</>
	);
}
type NativeSource = { entry: MentionTypeEntry; title: string };
function Picker({ native, insert, close, ...where }: Options & { close: () => void }) {
	const dialog = useRef<HTMLDialogElement>(null);
	const input = useRef<HTMLInputElement>(null);
	const providers = useProviders(where.surface);
	const types = useRegistry(MentionTypes);
	const text = useMessageText();
	const [query, search] = useState("");
	const [id, select] = useState("");
	const [chosen, preview] = useState("");
	const [notice, warn] = useState("");
	const [library, save] = usePreference(Library);
	const { pins, recent } = library;
	const selected = providers.find((p) => p.id === id);
	const mentions: NativeSource[] = native
		? Array.from(types?.values() ?? []).flatMap(({ value }) =>
				value.page.source ? [{ entry: value, title: text(value.page.title) }] : [],
			)
		: [];
	const mention = mentions.find((m) => `@${m.entry.type.name}` === id);
	const active = selected ? [selected] : id ? [] : providers.filter((p) => !p.explicit);
	const { reports, publish } = useReports();
	const key = selected?.id;
	const hits = ranked(active, reports, query, pins, recent);
	const detail = hits.find((hit) => hit.key === chosen);
	const status = key ? reports.get(key) : undefined;
	const loading = active.some((p) => reports.get(p.id)?.loading);
	const setLibrary = (value: typeof library) => {
		void save(value, BACKGROUND_CONTEXT).catch(() => warn("Could not save context preferences."));
	};
	function choose(id: string) {
		search("");
		select(id);
		preview("");
		input.current?.focus();
	}
	function finish(run: () => void) {
		dialog.current?.close();
		close();
		run();
	}
	useLayoutEffect(() => {
		const el = dialog.current;
		if (!el) return;
		el.showModal();
		input.current?.focus();
		return () => el.close();
	}, []);
	const browse = !id && !query;
	const visible = browse
		? hits.filter((h) => pins.includes(h.key) || recent.includes(h.key)).slice(0, 8)
		: hits.slice(0, 80);
	return (
		<dialog
			className={styles.box}
			ref={dialog}
			onCancel={close}
			aria-label="Browse context"
			data-context-dialog=""
			onKeyDown={(e) => {
				e.stopPropagation();
				if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
				const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-choice]"));
				if (!buttons.length) return;
				const index = e.target instanceof HTMLButtonElement ? buttons.indexOf(e.target) : -1;
				e.preventDefault();
				buttons[
					index < 0
						? e.key === "ArrowUp"
							? buttons.length - 1
							: 0
						: (index + (e.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length
				]?.focus();
			}}
		>
			<header className={styles.head}>
				{id ? (
					<button type="button" onClick={() => choose("")}>
						← All
					</button>
				) : null}
				<strong>{selected?.title ?? mention?.title ?? "Browse context"}</strong>
				<button type="button" onClick={close} aria-label="Close context">
					×
				</button>
			</header>
			<input
				ref={input}
				className={styles.query}
				type="text"
				aria-label="Search context"
				data-context-query=""
				maxLength={160}
				placeholder={selected?.explicit ? "Enter a query…" : "Search context…"}
				value={query}
				onChange={(e) => {
					search(e.target.value);
					preview("");
				}}
				onKeyDown={(e) => {
					if (e.key === "Enter") {
						e.preventDefault();
						if (!e.nativeEvent.isComposing)
							dialog.current?.querySelector<HTMLButtonElement>("[data-choice]")?.focus();
					}
				}}
			/>
			<section className={styles.body} key={id}>
				{selected && <p>{selected.description}</p>}
				{active.map((provider) => (
					<Feed
						key={provider.id}
						{...where}
						query={selected || provider.localQuery ? query : ""}
						provider={provider}
						publish={publish}
					/>
				))}
				{native && mention && (
					<NativeList native={native} entry={mention.entry} query={query} search={search} finish={finish} />
				)}
				{status?.notice && <output>{status.notice}</output>}
				{notice && <p>{notice}</p>}
				{browse && visible.length > 0 && <h4>Favorites & recent</h4>}
				{visible.map(({ key, item, provider }) => {
					const pinned = pins.includes(key);
					const eligible = !provider.explicit && key.length <= 512;
					function used(run: () => void) {
						if (eligible) setLibrary({ pins, recent: remember(recent, key, 15) });
						finish(run);
					}
					return (
						<div key={key} className={styles.result}>
							<div className={styles.line}>
								<button
									type="button"
									data-choice=""
									data-context-result={item.id}
									aria-expanded={detail?.key === key}
									onClick={() => preview(chosen === key ? "" : key)}
								>
									{provider.icon && <provider.icon />} {item.label}
									<small>
										{provider.title}
										{item.hint ? ` · ${item.hint}` : ""}
									</small>
								</button>
								{eligible && (
									<button
										type="button"
										aria-label={`${pinned ? "Unpin" : "Pin"} ${item.label}`}
										aria-pressed={pinned}
										onClick={() =>
											setLibrary({
												pins: pinned ? pins.filter((k) => k !== key) : remember(pins, key, 40),
												recent,
											})
										}
									>
										{pinned ? "★" : "☆"}
									</button>
								)}
							</div>
							{detail?.key === key && (
								<div className={styles.preview}>
									{item.preview && <p>{item.preview}</p>}
									{item.text && (
										<>
											<pre>{item.text}</pre>
											<button
												type="button"
												data-context-insert=""
												onClick={() => used(() => insert(item.text ?? ""))}
											>
												Insert into draft
											</button>
										</>
									)}
									{item.open && (
										<button type="button" onClick={() => used(() => item.open?.())}>
											{item.openLabel ?? "Open"}
										</button>
									)}
								</div>
							)}
						</div>
					);
				})}
				{loading && !browse && <p>Looking up context…</p>}
				{!browse && !mention && !visible.length && !loading && !status?.notice && (
					<p>
						{selected?.category === "apps"
							? "Search explicitly to load connected results."
							: "No matching references here."}
					</p>
				)}
				{!id &&
					Object.entries(categories).map(([category, title]) => {
						const list = providers.filter(
							(p) =>
								p.category === category &&
								(!query || `${p.title} ${p.id}`.toLowerCase().includes(query.toLowerCase())),
						);
						return list.length ? (
							<div key={category}>
								<h4>{title}</h4>
								{list.map((p: ContextProvider) => (
									<button
										key={p.id}
										type="button"
										data-choice=""
										data-context-provider={p.id}
										onClick={() => choose(p.id)}
									>
										{p.icon && <p.icon />} {p.title} ›<small>{p.description}</small>
									</button>
								))}
							</div>
						) : null;
					})}
				{!id && mentions.length > 0 && (
					<>
						<h4>Native @ mentions</h4>
						{mentions
							.filter((m) => m.title.toLowerCase().includes(query.toLowerCase()))
							.map(({ entry, title }) => (
								<button
									type="button"
									key={entry.type.name}
									data-choice=""
									data-context-native={entry.type.name}
									onClick={() => choose(`@${entry.type.name}`)}
								>
									{title} ›
								</button>
							))}
					</>
				)}
			</section>
			<footer>↑ ↓ Browse · Enter Select · Esc Close</footer>
		</dialog>
	);
}

// Only native composers can insert Pi's typed chips. Keep the original source, scope and expansion pipeline.
function NativeList({
	native,
	entry,
	query,
	search,
	finish,
}: {
	native: ComposerButtonProps;
	entry: MentionTypeEntry;
	query: string;
	search: (q: string) => void;
	finish: (run: () => void) => void;
}) {
	const [found, report] = useState<Found<JsonValue>>();
	const Source = entry.page.source;
	const scope = useMemo(() => ({ workspace: native.where.workspace }), [native.where.workspace]);
	if (!Source) return null;
	return (
		<>
			<Source query={query} where={native.where} scope={scope} base={true} purpose="insert" report={report} />
			{found?.query === query && (
				<>
					{found.error && <p>{found.error}</p>}
					{found.done && !found.items.length && <p>No matches here.</p>}
					{found.items.slice(0, 20).map((item) => (
						<button
							type="button"
							key={item.key}
							data-choice=""
							data-context-chip=""
							onClick={() => {
								if (item.continueWith !== undefined) {
									search(item.continueWith);
									return;
								}
								finish(() => {
									native.insert([
										{
											kind: "mention",
											id: crypto.randomUUID(),
											type: entry.type.name,
											subject: item.subject,
											label: item.label,
										},
										" ",
									]);
									native.focus();
								});
							}}
						>
							＠{item.label}
							<small>{item.hint}</small>
						</button>
					))}
				</>
			)}
		</>
	);
}
