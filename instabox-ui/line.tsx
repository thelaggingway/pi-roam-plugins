// A metric over time as a line with its values under the pointer. No library.

import { useLayoutEffect, useRef, useState } from "react";
import styles from "./line.module.css";

export type Point = { readonly at: number; readonly values: readonly number[] };
export type LineSeries = { readonly label: string; readonly color: string };

const HEIGHT = 130;
const LEFT = 52;
const PAD = 8;

export function Line({
	points,
	series,
	top,
	format,
	label,
}: {
	readonly points: readonly Point[];
	readonly series: readonly LineSeries[];
	/** The axis's end; left out: the highest value. */
	readonly top?: number;
	readonly format: (value: number) => string;
	readonly label: string;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const [width, setWidth] = useState(0);
	const [shown, setShown] = useState<number>();
	useLayoutEffect(() => {
		const element = ref.current;
		if (element === null) return;
		const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry?.contentRect.width ?? 0)));
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	const from = points[0]?.at ?? 0;
	const to = points.at(-1)?.at ?? 1;
	const max = top ?? Math.max(1, ...points.flatMap(({ values }) => values));
	const x = (at: number) => LEFT + ((at - from) / Math.max(1, to - from)) * (width - LEFT - 4);
	const y = (value: number) => PAD + (1 - Math.min(1, value / max)) * (HEIGHT - 2 * PAD);
	const at = shown === undefined ? undefined : points[shown];
	return (
		<div className={styles.plot} ref={ref}>
			{width === 0 ? null : (
				<svg
					aria-label={label}
					height={HEIGHT}
					onPointerLeave={() => setShown(undefined)}
					onPointerMove={(event) => {
						const px = event.clientX - event.currentTarget.getBoundingClientRect().left;
						const share = (px - LEFT) / Math.max(1, width - LEFT - 4);
						setShown(Math.min(points.length - 1, Math.max(0, Math.round(share * (points.length - 1)))));
					}}
					role="img"
					width={width}
				>
					{[0, 0.5, 1].map((share) => (
						<g key={share}>
							<line className={styles.grid} x1={LEFT} x2={width} y1={y(max * share)} y2={y(max * share)} />
							<text textAnchor="end" x={LEFT - 6} y={y(max * share) + 4}>
								{format(max * share)}
							</text>
						</g>
					))}
					{series.map(({ label: name, color }, of) => (
						<polyline
							className={styles.line}
							key={name}
							points={points.map((point) => `${x(point.at)},${y(point.values[of] ?? 0)}`).join(" ")}
							style={{ stroke: color }}
						/>
					))}
					{at === undefined ? null : (
						<>
							<line className={styles.cursor} x1={x(at.at)} x2={x(at.at)} y1={PAD} y2={HEIGHT - PAD} />
							{series.map(({ label: name, color }, of) => (
								<circle cx={x(at.at)} cy={y(at.values[of] ?? 0)} key={name} r={4} style={{ fill: color }} />
							))}
						</>
					)}
				</svg>
			)}
			<p className={styles.read}>
				<span>{TIME.format(at?.at ?? to)}</span>
				{series.map(({ label: name, color }, of) => (
					<span key={name}>
						<i style={{ background: color }} />
						{name} {format((at ?? points.at(-1))?.values[of] ?? 0)}
					</span>
				))}
			</p>
		</div>
	);
}

const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
