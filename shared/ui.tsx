// The pieces the suite's full-page apps draw with.

import type { ReactNode } from "react";
import styles from "./ui.module.css";

export { styles as ui };

export type Tone = "good" | "warn" | "bad" | "busy" | "rest";

/** A state in words with its colour beside it. */
export function Badge({ tone, children }: { readonly tone: Tone; readonly children: ReactNode }) {
	return (
		<span className={styles.badge} data-tone={tone}>
			{children}
		</span>
	);
}

export function Card({
	title,
	aside,
	children,
	name,
}: {
	readonly title: string;
	readonly aside?: ReactNode;
	readonly children: ReactNode;
	readonly name?: string;
}) {
	return (
		<section className={styles.card} data-card={name}>
			<div className={styles.cardHead}>
				<h2>{title}</h2>
				{aside}
			</div>
			{children}
		</section>
	);
}

export function Tiles({
	tiles,
}: {
	readonly tiles: readonly (readonly [label: string, value: ReactNode, note?: string])[];
}) {
	return (
		<div className={styles.tiles}>
			{tiles.map(([label, value, note]) => (
				<div className={styles.tile} key={label}>
					<span>{label}</span>
					<strong>{value}</strong>
					{note === undefined ? null : <span>{note}</span>}
				</div>
			))}
		</div>
	);
}

export function Facts({ facts }: { readonly facts: readonly (readonly [label: string, value: ReactNode])[] }) {
	return (
		<dl className={styles.facts}>
			{facts.map(([label, value]) => (
				<div key={label} style={{ display: "contents" }}>
					<dt>{label}</dt>
					<dd>{value}</dd>
				</div>
			))}
		</dl>
	);
}

/** An app's tabs, each a link of its own, so Back returns to the one before. */
export function Tabs<K extends string>({
	tabs,
	shown,
	onShow,
	label,
}: {
	readonly tabs: readonly (readonly [key: K, label: string])[];
	readonly shown: K;
	readonly onShow: (key: K) => void;
	readonly label: string;
}) {
	return (
		<nav aria-label={label} className={styles.tabs}>
			{tabs.map(([key, title]) => (
				<a
					aria-current={key === shown ? "page" : undefined}
					data-tab={key}
					href={`#${key}`}
					key={key}
					onClick={(event) => {
						event.preventDefault();
						onShow(key);
					}}
				>
					{title}
				</a>
			))}
		</nav>
	);
}

export function Empty({ children }: { readonly children: ReactNode }) {
	return <p className={styles.empty}>{children}</p>;
}

/** "5 min ago" of a time as JSON has it; a dash for none. */
export function ago(at: string | null, now: number = Date.now()): string {
	const then = at === null || at === "" ? Number.NaN : Date.parse(at);
	if (Number.isNaN(then)) return "–";
	const minutes = Math.round((now - then) / 60_000);
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes} min ago`;
	const hours = Math.round(minutes / 60);
	return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

export function usd(dollars: number): string {
	return `$${dollars.toFixed(dollars > 0 && dollars < 0.01 ? 4 : 2)}`;
}

export function bytes(count: number): string {
	const units = ["B", "KB", "MB", "GB", "TB"];
	let value = count;
	let at = 0;
	while (value >= 1024 && at < units.length - 1) {
		value /= 1024;
		at += 1;
	}
	return `${value >= 100 || at === 0 ? Math.round(value) : value.toFixed(1)} ${units[at]}`;
}
