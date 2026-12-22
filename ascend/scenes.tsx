// The atmosphere behind Home and a new session: one of a few scenes, each drawn with CSS and inline SVG alone, still,
// in colours that turn with the theme. Mountains is the fork's painted ridgelines (`scenery.ts`).

import { useId } from "react";
import type { SceneKey } from "./look.ts";
import styles from "./scenes.module.css";

/** `small`: a swatch in the Layout menu. */
export function Scene({ scene, small = false }: { readonly scene: SceneKey; readonly small?: boolean }) {
	return (
		<div aria-hidden className={styles.scene} data-scene={scene} data-small={small ? "" : undefined}>
			{scene === "contours" ? <Contours /> : scene === "coast" ? <Coast /> : scene === "dusk" ? <Dusk /> : null}
		</div>
	);
}

/** Numbers that look random and are the same on every page. */
function randomOf(seed: number): () => number {
	let state = seed;
	return () => {
		state = (Math.imul(1664525, state) + 1013904223) >>> 0;
		return state / 4294967296;
	};
}

const WIDE = 1600;
const HIGH = 900;
const CELL = 10;

/** The land the contour lines are of: a few round hills and hollows, none of them where the composer stands. */
function landAt(): (x: number, y: number) => number {
	const hills = [
		[180, 200, 330, 1],
		[60, 720, 300, 0.85],
		[1430, 190, 360, 1.1],
		[1500, 760, 310, 0.8],
		[800, -120, 380, 0.7],
		[720, 1010, 420, 0.75],
		[430, 480, 190, -0.3],
		[1130, 520, 210, -0.35],
	] as const;
	return (x, y) =>
		hills.reduce((sum, [cx, cy, reach, height]) => {
			const far = ((x - cx) ** 2 + ((y - cy) * 1.15) ** 2) / reach ** 2;
			return sum + height * Math.exp(-far);
		}, 0) +
		0.05 * Math.sin(x / 97 + y / 61) +
		0.035 * Math.sin(x / 41 - y / 73);
}

/** The line where the land is `level` high, as one SVG path: marching squares, its crossings placed in proportion. */
export function contour(land: (x: number, y: number) => number, level: number): string {
	const parts: string[] = [];
	const at = (value: number) => Math.round(value * 10) / 10;
	for (let y = 0; y < HIGH; y += CELL)
		for (let x = 0; x < WIDE; x += CELL) {
			const corners = [
				[x, y],
				[x + CELL, y],
				[x + CELL, y + CELL],
				[x, y + CELL],
			] as const;
			const heights = corners.map(([cx, cy]) => land(cx, cy) - level);
			const cuts: string[] = [];
			for (let side = 0; side < 4; side++) {
				const [a, b] = [heights[side]!, heights[(side + 1) % 4]!];
				if (a > 0 === b > 0) continue;
				const part = a / (a - b);
				const [[ax, ay], [bx, by]] = [corners[side]!, corners[(side + 1) % 4]!];
				cuts.push(`${at(ax + (bx - ax) * part)} ${at(ay + (by - ay) * part)}`);
			}
			for (let cut = 0; cut + 1 < cuts.length; cut += 2) parts.push(`M${cuts[cut]}L${cuts[cut + 1]}`);
		}
	return parts.join("");
}

const LEVELS = 13;
let lines: readonly { readonly path: string; readonly main: boolean }[] | undefined;

/** Drawn once per page: the land never changes. */
function contours() {
	lines ??= Array.from({ length: LEVELS }, (_, level) => ({
		path: contour(landAt(), 0.12 + level * 0.075),
		main: level % 4 === 0,
	}));
	return lines;
}

function Contours() {
	return (
		<svg aria-hidden="true" preserveAspectRatio="xMidYMid slice" viewBox={`0 0 ${WIDE} ${HIGH}`}>
			{contours().map(({ path, main }) => (
				<path d={path} data-main={main ? "" : undefined} key={path.slice(0, 40)} />
			))}
		</svg>
	);
}

/** A swell's edge as a path down to the scene's foot. */
function swell(y: number, height: number, length: number, shift: number): string {
	let path = `M${-shift} ${y}`;
	for (let x = -shift; x < WIDE; x += length)
		path += `c${length * 0.28} ${-height} ${length * 0.44} ${-height} ${length / 2} 0s${length * 0.28} ${height} ${length / 2} 0`;
	return `${path}V${HIGH}H${-shift}Z`;
}

const SWELLS = [
	[596, 5, 420, 60],
	[640, 9, 520, 240],
	[700, 13, 640, 20],
	[776, 17, 760, 380],
] as const;

function Coast() {
	const sky = useId();
	return (
		<svg aria-hidden="true" preserveAspectRatio="xMidYMax slice" viewBox={`0 0 ${WIDE} ${HIGH}`}>
			<radialGradient cx="50%" cy="66%" id={sky} r="60%">
				<stop data-part="glow" offset="0" />
				<stop data-part="clear" offset="1" />
			</radialGradient>
			<rect fill={`url(#${sky})`} height={HIGH} width={WIDE} />
			<circle cx="1180" cy="520" data-part="sun" r="58" />
			<rect data-part="sea" height={HIGH - 560} width={WIDE} y="560" />
			{SWELLS.map(([y, height, length, shift], layer) => (
				<path
					d={swell(y, height, length, shift)}
					data-part="swell"
					key={y}
					style={{ opacity: 0.3 + layer * 0.16 }}
				/>
			))}
		</svg>
	);
}

const STARS = (() => {
	const random = randomOf(7);
	return Array.from({ length: 150 }, () => ({
		x: Math.round(random() * WIDE),
		y: Math.round(random() ** 1.4 * 620),
		r: Math.round((0.5 + random() ** 3 * 1.5) * 10) / 10,
		light: Math.round((0.25 + random() * 0.7) * 100) / 100,
	}));
})();

function Dusk() {
	return (
		<svg aria-hidden="true" preserveAspectRatio="xMidYMax slice" viewBox={`0 0 ${WIDE} ${HIGH}`}>
			{STARS.map(({ x, y, r, light }) => (
				<circle cx={x} cy={y} data-part="star" key={`${x}:${y}`} opacity={light} r={r} />
			))}
			<path d="M0 770c210-60 330-20 520-44s250-74 430-52 300 62 460 30 140-34 190-40v236H0z" data-part="far" />
			<path d="M0 836c260-44 420 6 700-12s360-60 560-36 240 28 340 10v102H0z" data-part="near" />
		</svg>
	);
}
