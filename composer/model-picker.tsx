// T3-style horizontal-tabbed Model Picker replacing Pi Roam's `ModelPicker` component token:
// - Horizontal provider tabs (★ Favorites + every native/Bifrost provider + ACP provider tabs on Home)
// - Instant search across all providers with keyboard navigation (Up/Down/Enter, Left/Right tabs)
// - Inline reasoning/thinking level selection right inside the picker + active thinking footer strip
// - One-click ★ favorite saving/unsaving synced live with `composer`'s `@alias` presets

import { Button, Skeleton, Text } from "@earendil-works/elanor-react";
import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider, type ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import {
	AddIcon,
	AddThing,
	CheckIcon,
	navigate,
	Popover,
	SmartToyIcon,
	useAction,
	useCommand,
	usePopup,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute } from "@earendil-works/pi-roam/v1/web/chrome";
import { useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import type { ModelPickerProps } from "@earendil-works/pi-roam/v1/web/providers";
import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type AcpPickerBridge, useAcpPickerBridge } from "../shared/acp-bridge.ts";
import { usePi } from "../shared/sessions/sessions.ts";
import { OpenModelPickerCommand } from "./commands.web.ts";
import { EffortBoundary, useEfforts } from "./effort-feed.tsx";
import { acpEffort, levelsFor, pickEffort } from "./efforts.ts";
import styles from "./model-picker.module.css";
import {
	buildPickerSearch,
	buildProviderTabs,
	filterPickerItems,
	groupPickerItems,
	initialTabId,
	type NativePickerItem,
	PICKER_PAGE,
	type PickerItem,
	type PickerTab,
	pickerOrder,
	pickerPage,
	shortProviderLabel,
	type ThinkingLevel,
	toggleFavoritePreset,
	updateFavoriteThinking,
} from "./picker-logic.ts";
import { acpPreset, freeAlias, PRESETS_MAX, Presets } from "./presets.ts";

const NO_ACP: readonly never[] = [];
const DEFAULT_THINKING: ThinkingLevel = "medium";

function findOffered(models: readonly ProviderRows[], value: ModelChoice | null) {
	if (value === null) return undefined;
	for (const row of models) {
		if (row.provider !== value.provider) continue;
		const info = row.models.find((m) => m.model === value.model);
		if (info !== undefined) {
			return {
				info,
				providerName: row.name || row.providerName,
				providerLabel: shortProviderLabel(row.name || row.providerName || "Provider"),
			};
		}
	}
	return undefined;
}

function showsThinking(chosen: ReturnType<typeof findOffered>, value: ModelChoice | null): boolean {
	if (value === null) return false;
	return chosen === undefined || chosen.info.reasoning;
}

export function TabbedModelPicker({
	models,
	value,
	onChange,
	onNone,
	returnFocus,
	variant = "field",
	addProvidersAt,
	ref,
}: ModelPickerProps) {
	const popup = usePopup();
	const bridge = useAcpPickerBridge();
	const acpBridge = bridge?.inlineOnly ? undefined : bridge;
	const target = acpBridge?.nativePicker;
	useLayoutEffect(() => {
		if (!target || !onChange || variant !== "ghost" || !addProvidersAt) return;
		target.current = onChange;
		return () => {
			if (target.current === onChange) target.current = null;
		};
	}, [target, onChange, variant, addProvidersAt]);
	const pi = usePi();
	const chosen = useMemo(() => (models === undefined ? undefined : findOffered(models, value)), [models, value]);
	const addTarget = addProvidersAt ?? (pi === PI_WORKSPACE ? undefined : pi);
	const [addOpen, setAddOpen] = useState(false);

	useImperativeHandle(
		ref,
		() => ({
			open: () => popup.onOpenChange(true),
		}),
		[popup],
	);
	useCommand(OpenModelPickerCommand, () => popup.onOpenChange(!popup.open));

	if (models === undefined) {
		return variant === "ghost" ? (
			<span className={styles.loadingGhost} data-providers-picker="loading">
				<Skeleton>Model…</Skeleton>
			</span>
		) : (
			<span className={styles.loadingField} data-providers-picker="loading">
				<Skeleton>Loading models…</Skeleton>
			</span>
		);
	}

	const hasAnyModel = models.some((row) => row.models.length > 0) || (acpBridge?.providers.length ?? 0) > 0;

	const active = acpBridge?.editingPreset ? acpBridge.active : undefined;
	const displayLabel = active
		? active.modelName
		: chosen !== undefined
			? chosen.info.name
			: value !== null
				? value.model
				: "Choose model";
	const displayProvider = active?.providerName ?? chosen?.providerLabel;
	const canReason = showsThinking(chosen, value);
	const summary = [displayLabel, chosen?.providerName, canReason ? value?.thinking : undefined]
		.filter(Boolean)
		.join(" · ");

	if (!hasAnyModel && onChange === undefined) {
		return variant === "ghost" ? null : <Text data-providers-picker="none">No model providers</Text>;
	}

	if (onChange === undefined) {
		if (variant === "rows") {
			return (
				<>
					<ValueRow label="Model" value={displayLabel} />
					{canReason && value !== null ? <ValueRow label="Thinking" value={value.thinking} /> : null}
				</>
			);
		}
		return (
			<span className={styles.readOnly} data-providers-picker="read">
				<span>{displayLabel}</span>
				{canReason && value !== null ? <small>{value.thinking}</small> : null}
			</span>
		);
	}

	const close = () => {
		popup.onOpenChange(false);
		returnFocus?.();
	};

	const trigger =
		variant === "rows" ? (
			<ValueRow
				data={{ "data-providers-model-trigger": "", "data-providers-picker": "pick" }}
				label="Model"
				onChoose={() => popup.onOpenChange(true)}
				value={
					<span className={styles.rowValue}>
						{displayLabel}
						{canReason && value !== null ? <small> · {value.thinking}</small> : null}
					</span>
				}
			/>
		) : (
			<Popover.Trigger
				aria-label="Choose model and thinking level"
				aria-description={summary}
				title={summary}
				className={variant === "ghost" ? styles.ghostTrigger : styles.fieldTrigger}
				data-providers-model-trigger=""
				data-providers-picker="pick"
			>
				<span className={styles.triggerName}>{displayLabel}</span>
				{displayProvider !== undefined ? <span className={styles.triggerProvider}>({displayProvider})</span> : null}
				{canReason && value !== null ? (
					<span className={styles.triggerThinking} data-providers-thinking="">
						<span className={styles.fullLevel}>{value.thinking}</span>
						<span className={styles.shortLevel}>
							{value.thinking === "medium"
								? "Med"
								: value.thinking === "minimal"
									? "Min"
									: value.thinking === "xhigh"
										? "XHi"
										: value.thinking}
						</span>
					</span>
				) : null}
			</Popover.Trigger>
		);

	return (
		<>
			<Popover.Root popup={popup}>
				{trigger}
				<Popover.Portal>
					<Popover.Positioner align="start" side={variant === "ghost" ? "top" : "bottom"} sideOffset={6}>
						<Popover.Popup aria-label="Model picker" className={styles.popup} data-composer-model-picker="">
							<EffortBoundary>
								<PickerPanel
									summary={value === null ? undefined : summary}
									acpBridge={acpBridge}
									addProvidersAt={addTarget}
									models={models}
									onAddProvider={
										addTarget === undefined
											? undefined
											: () => {
													popup.onOpenChange(false);
													setAddOpen(true);
												}
									}
									onChange={onChange}
									onClose={close}
									onNone={onNone}
									value={value}
								/>
							</EffortBoundary>
						</Popover.Popup>
					</Popover.Positioner>
				</Popover.Portal>
			</Popover.Root>
			{addOpen && addTarget !== undefined ? (
				<AddThing
					kind={ModelProvider}
					onAdded={() => setAddOpen(false)}
					onClose={() => setAddOpen(false)}
					workspace={addTarget}
				/>
			) : null}
		</>
	);
}

function PickerPanel({
	summary,
	models,
	value,
	onChange,
	onNone,
	onClose,
	onAddProvider,
	acpBridge,
}: {
	readonly summary: string | undefined;
	readonly models: readonly ProviderRows[];
	readonly value: ModelChoice | null;
	readonly onChange: (choice: ModelChoice) => void;
	readonly onNone: (() => void) | undefined;
	readonly onClose: () => void;
	readonly onAddProvider: (() => void) | undefined;
	readonly addProvidersAt: ModelPickerProps["addProvidersAt"];
	readonly acpBridge: AcpPickerBridge | undefined;
}) {
	const [presets, setPresets] = usePreference(Presets);
	const savePreset = useAction();
	const { overlap } = savePreset;
	const settingsHref = useModalRouteHref();
	const acpProviders = acpBridge?.providers ?? NO_ACP;

	const tabs = useMemo(() => buildProviderTabs(models, presets, acpProviders), [models, presets, acpProviders]);
	const [selectedTab, setSelectedTab] = useState<string>(() =>
		initialTabId(tabs, value, acpBridge?.active?.providerId),
	);
	const [query, setQuery] = useState("");
	const [highlight, setHighlight] = useState(0);
	const [limit, setLimit] = useState(PICKER_PAGE);
	const resetList = () => {
		setHighlight(0);
		setLimit(PICKER_PAGE);
	};
	const searchRef = useRef<HTMLInputElement>(null);
	const highlightedRow = useRef<HTMLDivElement>(null);
	const keyboardMove = useRef(false);
	useLayoutEffect(() => {
		if (keyboardMove.current) highlightedRow.current?.scrollIntoView({ block: "nearest" });
		keyboardMove.current = false;
	});

	// Keep selected tab valid if providers reload while open.
	const activeTab = tabs.some((t) => t.id === selectedTab) ? selectedTab : (tabs[0]?.id ?? "favorites");

	const searching = query.trim() !== "";
	const search = useMemo(
		() => (searching ? buildPickerSearch({ models, presets, acpProviders }) : undefined),
		[searching, models, presets, acpProviders],
	);
	const items = useMemo(
		() =>
			filterPickerItems({
				tabId: activeTab,
				search,
				query,
				models,
				presets,
				acpProviders,
			}),
		[activeTab, query, models, presets, acpProviders, search],
	);

	const sections = useMemo(() => groupPickerItems(items, query, activeTab), [items, query, activeTab]);

	// Render only the first batch on open, search or tab change. Scrolling and keyboard traversal reveal more.
	const visible = useMemo(() => pickerPage(sections, limit), [sections, limit]);
	const more = limit < items.length;
	const revealMore = () => setLimit(limit + PICKER_PAGE);

	// Auto-focus search on non-touch screens (avoids popping up virtual keyboard on mobile).
	useEffect(() => {
		if (typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches) return;
		searchRef.current?.focus({ preventScroll: true });
	}, []);

	const chosen = useMemo(() => findOffered(models, value), [models, value]);
	const canReason = showsThinking(chosen, value);
	const efforts = useEfforts();
	const levels = useCallback(
		(item: NativePickerItem) => levelsFor(efforts, models, item.provider, item.model.model),
		[efforts, models],
	);
	const activeLevels = value ? levelsFor(efforts, models, value.provider, value.model) : [];
	const currentThinking: ThinkingLevel = value?.thinking ?? DEFAULT_THINKING;

	const pickNative = useCallback(
		(item: NativePickerItem, level?: ThinkingLevel) => {
			const thinking = pickEffort(
				levels(item),
				level ?? item.preset?.thinking ?? value?.thinking ?? DEFAULT_THINKING,
				level !== undefined || item.preset !== undefined,
			);
			if (thinking === undefined) return;
			acpBridge?.onClearAcp();
			onChange({ provider: item.provider, model: item.model.model, thinking });
			if (level !== undefined) {
				const updated = acpBridge?.editingPreset
					? undefined
					: updateFavoriteThinking(presets, item.provider, item.model.model, level);
				if (updated !== undefined) void overlap((ctx) => setPresets(updated, ctx));
			}
			onClose();
		},
		[levels, value, acpBridge, onChange, presets, overlap, setPresets, onClose],
	);

	const preferredAcp = useCallback(
		(item: Extract<PickerItem, { kind: "acp" }>) => {
			const pick = acpBridge?.active;
			return acpEffort(
				item.modelId,
				item.thoughtLevels,
				pick?.providerId === item.acp.providerId && pick.model === item.modelId
					? pick.thoughtLevel
					: item.preset?.acpLevel,
			);
		},
		[acpBridge],
	);
	const pickAcp = useCallback(
		(item: Extract<PickerItem, { kind: "acp" }>, level?: string) => {
			if (acpBridge === undefined) return;
			acpBridge.onPickAcp({
				providerId: item.acp.providerId,
				providerName: item.acp.name,
				harness: item.acp.harness,
				model: item.modelId,
				modelName: item.modelName,
				thoughtLevel: level ?? preferredAcp(item),
				thoughtLevels: item.thoughtLevels,
			});
			onClose();
		},
		[acpBridge, onClose, preferredAcp],
	);

	const toggleStar = useCallback(
		(item: PickerItem) => {
			if (item.kind === "acp") {
				if (!item.modelId) return;
				const next = item.preset
					? presets.filter((p) => p !== item.preset)
					: [
							...presets,
							acpPreset(freeAlias(item.modelId, presets), item.acp.providerId, item.modelId, preferredAcp(item)),
						];
				if (next.length <= PRESETS_MAX) void overlap((ctx) => setPresets(next, ctx));
				return;
			}
			const thinking = pickEffort(
				levels(item),
				value?.provider === item.provider && value.model === item.model.model ? value.thinking : DEFAULT_THINKING,
				false,
			);
			if (!thinking && !item.preset) return;
			const next = toggleFavoritePreset(presets, {
				name: item.model.name,
				provider: item.provider,
				model: item.model.model,
				thinking: thinking ?? DEFAULT_THINKING,
			});
			void overlap((ctx) => setPresets(next, ctx));
		},
		[levels, value, presets, overlap, setPresets, preferredAcp],
	);

	const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
		if (event.key === "ArrowDown" || event.key === "ArrowUp") keyboardMove.current = true;
		if (event.key === "ArrowDown") {
			event.preventDefault();
			if (highlight + 1 >= limit && more) revealMore();
			setHighlight((i) => Math.min(Math.max(items.length - 1, 0), i + 1));
			return;
		}
		if (event.key === "ArrowUp") {
			event.preventDefault();
			setHighlight((i) => Math.max(0, i - 1));
			return;
		}
		if (event.key === "Enter") {
			const target = pickerOrder(sections)[highlight];
			if (target === undefined) return;
			event.preventDefault();
			if (target.kind === "native") pickNative(target);
			else pickAcp(target);
			return;
		}
		if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && query === "" && tabs.length > 1) {
			event.preventDefault();
			const idx = tabs.findIndex((t) => t.id === activeTab);
			const delta = event.key === "ArrowRight" ? 1 : -1;
			const next = tabs[(idx + delta + tabs.length) % tabs.length];
			if (next !== undefined) {
				setSelectedTab(next.id);
				resetList();
			}
		}
	};

	let flatIndex = 0;

	return (
		<div className={styles.panel}>
			{summary ? (
				<div className={styles.currentChoice}>
					<strong>Current</strong> {summary}
				</div>
			) : null}
			{/* Row 1: Horizontal Provider Tabs */}
			<div className={styles.tabBar}>
				<div
					className={styles.tabScroll}
					onWheel={(event) => {
						if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
							event.currentTarget.scrollLeft += event.deltaY;
						}
					}}
					role="tablist"
				>
					{tabs.map((tab) => (
						<TabButton
							active={tab.id === activeTab && query.trim() === ""}
							key={tab.id}
							onSelect={() => {
								setSelectedTab(tab.id);
								setQuery("");
								resetList();
								searchRef.current?.focus({ preventScroll: true });
							}}
							tab={tab}
						/>
					))}
				</div>
				{onAddProvider !== undefined ? (
					<button
						aria-label="Add model provider"
						className={styles.addProviderBtn}
						onClick={onAddProvider}
						title="Add model provider"
						type="button"
					>
						<AddIcon />
					</button>
				) : null}
			</div>

			{/* Row 2: Instant Search Across Providers */}
			<div className={styles.searchBar}>
				<input
					aria-label="Search models"
					className={styles.searchInput}
					data-providers-search=""
					onChange={(event) => {
						setQuery(event.currentTarget.value);
						resetList();
					}}
					onKeyDown={onSearchKeyDown}
					placeholder="Search models across all providers…"
					ref={searchRef}
					value={query}
				/>
				{query !== "" ? (
					<button
						aria-label="Clear search"
						className={styles.clearBtn}
						onClick={() => {
							setQuery("");
							resetList();
							searchRef.current?.focus({ preventScroll: true });
						}}
						type="button"
					>
						×
					</button>
				) : null}
			</div>

			{onNone !== undefined ? (
				<button
					className={styles.noModelBtn}
					data-providers-no-model=""
					onClick={() => {
						onNone();
						onClose();
					}}
					type="button"
				>
					<span>No model</span>
					{value === null ? <CheckIcon /> : null}
				</button>
			) : null}

			{/* Row 3: Scrollable Model Rows */}
			<div
				className={styles.list}
				data-providers-models=""
				key={JSON.stringify([activeTab, query])}
				onScroll={
					more
						? (event) => {
								const list = event.currentTarget;
								if (list.scrollHeight - list.scrollTop <= list.clientHeight * 1.5) revealMore();
							}
						: undefined
				}
			>
				{items.length === 0 ? (
					<div className={styles.empty}>
						{activeTab === "favorites" && query.trim() === "" ? (
							<p>No favorites yet — click ★ on any model to save it.</p>
						) : models.length === 0 && acpProviders.length === 0 ? (
							<>
								<p>No models offered here yet.</p>
								{onAddProvider !== undefined ? (
									<Button density="compact" hierarchy="secondary" onClick={onAddProvider} type="button">
										Add a model provider
									</Button>
								) : null}
							</>
						) : (
							<p>No matching models.</p>
						)}
					</div>
				) : (
					visible.map((section, sectionIdx) => (
						<div className={styles.section} key={section.label ?? `sec-${sectionIdx}`}>
							{section.label !== null ? <div className={styles.sectionLabel}>{section.label}</div> : null}
							{section.items.map((item) => {
								const idx = flatIndex++;
								return (
									<PickerRow
										key={item.key}
										item={item}
										idx={idx}
										highlighted={idx === highlight ? highlightedRow : undefined}
										value={value}
										searching={searching}
										showProviderMeta={searching || activeTab === "favorites"}
										pickAcp={pickAcp}
										pickNative={pickNative}
										levels={levels}
										toggleStar={toggleStar}
										setHighlight={setHighlight}
									/>
								);
							})}
						</div>
					))
				)}
				{more ? (
					<button type="button" className={styles.noModelBtn} onClick={revealMore}>
						Show more models
					</button>
				) : null}
			</div>

			{/* Row 4: Inline Reasoning Level Strip + Presets Settings Link */}
			<div className={styles.footer}>
				{canReason && value !== null ? (
					<div className={styles.thinkingStrip}>
						<span className={styles.footerLabel}>
							{activeLevels.includes(currentThinking) ? "Reasoning" : "Choose a supported level"}
						</span>
						<div className={styles.thinkingGroup}>
							{activeLevels.map((level) => (
								<button
									aria-pressed={currentThinking === level}
									data-providers-level={level}
									key={level}
									onClick={() => {
										onChange({ ...value, thinking: level });
										const updated = acpBridge?.editingPreset
											? undefined
											: updateFavoriteThinking(presets, value.provider, value.model, level);
										if (updated !== undefined) void overlap((ctx) => setPresets(updated, ctx));
									}}
									type="button"
								>
									{shortLevel(level)}
								</button>
							))}
						</div>
					</div>
				) : (
					<span className={styles.footerHint}>
						{acpProviders.length > 0
							? acpBridge?.editingPreset
								? "Choose an ACP model or thinking level"
								: "ACP tabs start a dedicated ACP session"
							: "Star any model to save a preset"}
					</span>
				)}
				<a
					className={styles.editPresetsLink}
					href={settingsHref(MeModalRoute, ["presets"])}
					onClick={(event) => {
						if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
						event.preventDefault();
						onClose();
						navigate(settingsHref(MeModalRoute, ["presets"]));
					}}
				>
					Edit @aliases
				</a>
			</div>
		</div>
	);
}

const PickerRow = memo(function PickerRow({
	item,
	idx,
	highlighted,
	value,
	searching,
	showProviderMeta,
	pickAcp,
	pickNative,
	levels,
	toggleStar,
	setHighlight,
}: {
	readonly item: PickerItem;
	readonly idx: number;
	readonly highlighted: React.RefObject<HTMLDivElement | null> | undefined;
	readonly value: ModelChoice | null;
	readonly searching: boolean;
	readonly showProviderMeta: boolean;
	readonly pickAcp: (item: Extract<PickerItem, { kind: "acp" }>, level?: string) => void;
	readonly levels: (item: NativePickerItem) => readonly ThinkingLevel[];
	readonly pickNative: (item: NativePickerItem, level?: ThinkingLevel) => void;
	readonly toggleStar: (item: PickerItem) => void;
	readonly setHighlight: (index: number) => void;
}) {
	if (item.kind === "acp") {
		return (
			<div className={styles.row} ref={highlighted} data-highlighted={highlighted ? "" : undefined}>
				{item.modelId && (
					<button
						type="button"
						className={styles.starBtn}
						data-starred={item.preset ? "" : undefined}
						aria-pressed={!!item.preset}
						aria-label={
							item.preset ? `Remove ${item.modelName} from favorites` : `Save ${item.modelName} as favorite`
						}
						onClick={() => toggleStar(item)}
					>
						{item.preset ? "★" : "☆"}
					</button>
				)}
				<button
					className={styles.rowMain}
					data-picker-acp={item.modelId || "default"}
					onClick={() => pickAcp(item)}
					onMouseMove={highlighted ? undefined : () => setHighlight(idx)}
					type="button"
				>
					<span className={styles.acpBadge}>
						<SmartToyIcon />
					</span>
					<span className={styles.rowTitle}>
						<span>
							<span className={styles.modelNameText}>{item.modelName}</span>
							{item.preset && <b className={styles.aliasTag}>@{item.preset.alias}</b>}
						</span>
						{searching || item.description !== undefined ? (
							<small>{searching ? `${item.acp.name} · ACP` : item.description}</small>
						) : null}
					</span>
				</button>
				{item.thoughtLevels.length > 0 ? (
					<div className={styles.effortPills}>
						{item.thoughtLevels.map((lvl) => (
							<button
								key={lvl}
								onClick={() => pickAcp(item, lvl)}
								aria-pressed={lvl === item.preset?.acpLevel}
								title={`Use ${lvl} reasoning`}
								type="button"
							>
								{shortLevel(lvl)}
							</button>
						))}
					</div>
				) : null}
			</div>
		);
	}
	const isSelected = value !== null && value.provider === item.provider && value.model === item.model.model;
	const allowed = levels(item);
	const invalidPreset = item.preset !== undefined && !allowed.includes(item.preset.thinking);
	const activeLevel = isSelected ? value.thinking : item.preset?.thinking;

	return (
		<div
			className={styles.row}
			ref={highlighted}
			data-highlighted={highlighted ? "" : undefined}
			data-selected={isSelected ? "" : undefined}
		>
			<button
				aria-label={
					item.preset !== undefined
						? `Remove ${item.model.name} from favorites`
						: `Save ${item.model.name} as favorite`
				}
				aria-pressed={item.preset !== undefined}
				className={styles.starBtn}
				data-starred={item.preset !== undefined ? "" : undefined}
				onClick={() => toggleStar(item)}
				title={
					item.preset !== undefined
						? `Saved as @${item.preset.alias} (${item.preset.thinking}) — click to remove`
						: "Save to Favorites"
				}
				type="button"
			>
				{item.preset !== undefined ? "★" : "☆"}
			</button>
			<button
				className={styles.rowMain}
				data-providers-model={item.model.model}
				disabled={invalidPreset || !allowed.length}
				title={invalidPreset ? "Saved reasoning level unavailable. Edit the preset or choose a level." : undefined}
				onClick={() => pickNative(item)}
				onMouseMove={highlighted ? undefined : () => setHighlight(idx)}
				type="button"
			>
				<span className={styles.rowTitle}>
					<span title={item.model.name}>
						<span className={styles.modelNameText}>{item.model.name}</span>
						{item.preset !== undefined ? <b className={styles.aliasTag}>@{item.preset.alias}</b> : null}
					</span>
					{showProviderMeta ? <small>{item.providerLabel}</small> : null}
				</span>
				{isSelected ? (
					<span className={styles.check}>
						<CheckIcon />
					</span>
				) : null}
			</button>
			{item.model.reasoning || invalidPreset ? (
				<div className={styles.effortPills}>
					{allowed.map((lvl) => (
						<button
							aria-pressed={activeLevel === lvl}
							key={lvl}
							onClick={() => pickNative(item, lvl)}
							title={`Pick ${item.model.name} with ${lvl} reasoning`}
							type="button"
						>
							{shortLevel(lvl)}
						</button>
					))}
				</div>
			) : null}
		</div>
	);
});

function TabButton({
	tab,
	active,
	onSelect,
}: {
	readonly tab: PickerTab;
	readonly active: boolean;
	readonly onSelect: () => void;
}) {
	return (
		<button
			aria-selected={active}
			className={styles.tab}
			data-active={active ? "" : undefined}
			data-picker-tab={tab.id}
			onClick={onSelect}
			role="tab"
			title={
				tab.kind === "favorites"
					? "Favorite models & @presets"
					: tab.kind === "acp"
						? `${tab.acp.name} (ACP · ${tab.acp.statusLabel})`
						: `${tab.fullName} (${tab.count} models)`
			}
			type="button"
		>
			{tab.kind === "favorites" ? (
				<>
					<span className={styles.starIcon}>★</span>
					{tab.count > 0 ? <small>{tab.count}</small> : null}
				</>
			) : tab.kind === "acp" ? (
				<>
					<SmartToyIcon />
					<span>{tab.label}</span>
					<small className={styles.acpTabTag}>ACP</small>
				</>
			) : (
				<>
					<span>{tab.label}</span>
					<small>{tab.count}</small>
				</>
			)}
		</button>
	);
}

function shortLevel(level: string): string {
	switch (level) {
		case "minimal":
			return "min";
		case "medium":
			return "med";
		case "xhigh":
			return "xhigh";
		default:
			return level;
	}
}
