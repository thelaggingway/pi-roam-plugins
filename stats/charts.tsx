// biome-ignore-all lint/a11y/noStaticElementInteractions: SVG has no element for a hoverable time step; each is focusable and named.
// biome-ignore-all lint/a11y/noNoninteractiveTabindex: a step's values show on focus as on hover.
// biome-ignore-all lint/a11y/useSemanticElements: an SVG is no fieldset.
// The history's charts: plain SVG and boxes, no library. A time chart shows its values on hover and focus; every value
// is in a table on the page too.

import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { niceTop } from "./figures.ts";
import { KINDS } from "./kinds.ts";
import styles from "./stats.module.css";

/** One time step: its label on the axis, its full name, and its values by series. */
export type Step = {
	readonly key: number;
	readonly tick: string;
	readonly name: string;
	readonly values: readonly number[];
};
/** A stacked series; `kind` colours it. */
export type Series = { readonly label: string; readonly kind: (typeof KINDS)[number]["key"] };

const HEIGHT = 200;
const TOP = 10;
const BOTTOM = 22;
const LEFT = 58;
const GAP = 2;

/** Columns over time, each a stack of `series` (one: a plain column). */
export function Columns({
	steps,
	series,
	format,
	axis = format,
	label,
}: {
	readonly steps: readonly Step[];
	readonly series: readonly Series[];
	readonly format: (value: number) => string;
	/** The axis's own figures, where they differ. */
	readonly axis?: (value: number) => string;
	readonly label: string;
}) {
	const [ref, width] = useWidth();
	const [shown, setShown] = useState<number>();
	const top = niceTop(Math.max(...steps.map((step) => total(step.values)), 0));
	const plot = HEIGHT - TOP - BOTTOM;
	const band = Math.max(0, width - LEFT) / Math.max(1, steps.length);
	const bar = Math.max(2, Math.min(24, band * 0.7));
	const y = (value: number) => TOP + plot - (top === 0 ? 0 : (value / top) * plot);
	// A tick every so many steps, so labels never touch.
	const every = Math.max(1, Math.ceil(56 / Math.max(1, band)));
	const step = shown === undefined ? undefined : steps[shown];
	return (
		<div className={styles.plot} ref={ref}>
			{width === 0 ? null : (
				<svg
					aria-label={label}
					height={HEIGHT}
					onPointerLeave={() => setShown(undefined)}
					role="group"
					width={width}
				>
					{[0, 0.5, 1].map((share) => (
						<g key={share}>
							<line className={styles.gridline} x1={LEFT} x2={width} y1={y(top * share)} y2={y(top * share)} />
							<text textAnchor="end" x={LEFT - 8} y={y(top * share) + 4}>
								{axis(top * share)}
							</text>
						</g>
					))}
					{steps.map(({ key, tick, name, values }, at) => {
						const x = LEFT + band * at;
						let below = 0;
						const drawn = values.flatMap((value, of) => {
							if (value <= 0) return [];
							const from = below;
							below += value;
							return [{ from, to: below, of }];
						});
						return (
							<g key={key}>
								{drawn.map(({ from, to, of }, place) => {
									const last = place === drawn.length - 1;
									const upper = y(to);
									const height = Math.max(1, y(from) - upper - (place === 0 ? 0 : GAP));
									return (
										<path
											className={styles.mark}
											d={column(x + (band - bar) / 2, upper, bar, height, last ? 4 : 0)}
											data-kind={series[of]?.kind}
											key={series[of]?.kind}
										/>
									);
								})}
								<rect
									aria-label={`${name}: ${values.map((value, of) => `${series[of]?.label} ${format(value)}`).join(", ")}`}
									className={styles.hit}
									data-stats-step={total(values) > 0 ? "filled" : "empty"}
									height={plot}
									onBlur={() => setShown(undefined)}
									onFocus={() => setShown(at)}
									onPointerEnter={() => setShown(at)}
									tabIndex={total(values) > 0 ? 0 : -1}
									width={band}
									x={x}
									y={TOP}
								/>
								{at % every === 0 ? (
									<text textAnchor="middle" x={x + band / 2} y={HEIGHT - 6}>
										{tick}
									</text>
								) : null}
							</g>
						);
					})}
				</svg>
			)}
			{step === undefined || shown === undefined ? null : (
				<div
					className={styles.tooltip}
					data-stats-tooltip=""
					style={
						LEFT + band * shown > width / 2
							? { insetInlineEnd: width - (LEFT + band * shown) + 8, top: TOP }
							: { insetInlineStart: LEFT + band * (shown + 1) + 8, top: TOP }
					}
				>
					<strong>{step.name}</strong>
					{series.map(({ label: of, kind }, at) => (
						<span data-kind={kind} key={kind}>
							<i>
								<span className={styles.swatch} />
								{of}
							</i>
							{format(step.values[at] ?? 0)}
						</span>
					))}
					{series.length > 1 ? (
						<span>
							<i>Total</i>
							{format(total(step.values))}
						</span>
					) : null}
				</div>
			)}
		</div>
	);
}

export function Legend() {
	return (
		<span className={styles.legend}>
			{KINDS.map(({ key, label }) => (
				<span data-kind={key} key={key}>
					<span className={styles.swatch} />
					{label}
				</span>
			))}
		</span>
	);
}

/** A bar per row, the value at its end. */
export function Bars({
	rows,
	format,
}: {
	readonly rows: readonly { readonly key: string; readonly label: ReactNode; readonly value: number | undefined }[];
	readonly format: (value: number) => string;
}) {
	const top = Math.max(...rows.map((row) => row.value ?? 0), 0);
	return (
		<ul className={styles.bars}>
			{rows.map(({ key, label, value }) => (
				<li key={key}>
					<div className={styles.barLabel}>
						<span>{label}</span>
						<strong>{value === undefined ? "–" : format(value)}</strong>
					</div>
					<div className={styles.barTrack}>
						{value === undefined || top === 0 ? null : (
							<div className={styles.bar} style={{ inlineSize: `${(value / top) * 100}%` }} />
						)}
					</div>
				</li>
			))}
		</ul>
	);
}

const total = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);

/** A column square at its base, its top corners rounded by `radius` where it is tall enough. */
function column(x: number, y: number, width: number, height: number, radius: number): string {
	const r = Math.min(radius, height, width / 2);
	return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

/** An element's width, followed. */
function useWidth() {
	const ref = useRef<HTMLDivElement>(null);
	const [width, setWidth] = useState(0);
	useLayoutEffect(() => {
		const element = ref.current;
		if (element === null) return;
		const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry?.contentRect.width ?? 0)));
		observer.observe(element);
		setWidth(Math.floor(element.getBoundingClientRect().width));
		return () => observer.disconnect();
	}, []);
	return [ref, width] as const;
}
