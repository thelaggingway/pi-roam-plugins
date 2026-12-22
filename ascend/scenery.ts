// The ridgelines behind Home: painted once per palette to an image, so nothing is drawn while a page scrolls.
// Ported from the T3 Code fork's `ascendScenery.ts`; the design is Fayeque Peerzade's.

const WIDTH = 1600;
const HEIGHT = 500;
const PEAKS = 6;
const NOISE = 4096;

type Rgb = readonly [number, number, number];

function randomOf(seed: number): () => number {
	let state = seed;
	return () => {
		state = (Math.imul(1664525, state) + 1013904223) >>> 0;
		return state / 4294967296;
	};
}

/** Six ridgelines, back to front, as a height per column: low in the middle, where the composer stands. */
function ridgelines(width: number, height: number): Float32Array[] {
	const random = randomOf(55);
	const noise = Float32Array.from({ length: NOISE }, () => random() - 0.5);
	const sample = (position: number) => {
		const cell = Math.floor(position);
		const part = position - cell;
		return noise[cell & (NOISE - 1)]! * (1 - part) + noise[(cell + 1) & (NOISE - 1)]! * part;
	};
	return Array.from({ length: PEAKS }, (_, layer) => {
		const ridge = new Float32Array(width);
		for (let x = 0; x < width; x++) {
			const u = x / width;
			const offset = (x * 2400) / width + layer * 3201;
			let y =
				63 + layer * 74 + Math.sin(13 * u + layer * 2) * 43 + (465 - 51 * layer) * Math.sin(Math.PI * u) ** 1.45;
			for (let step = 420; step > 1; step *= 0.48) y += step * 0.45 * sample(offset / step);
			ridge[x] = (y * height) / 760;
		}
		return ridge;
	});
}

function paint(peaks: readonly Rgb[], dark: boolean): ImageData {
	const image = new ImageData(WIDTH, HEIGHT);
	const { data } = image;
	const random = randomOf(56);
	const light = dark ? 0.2 : 0.48;
	const shade = dark ? 0.34 : 0.22;
	ridgelines(WIDTH, HEIGHT).forEach((ridge, layer) => {
		const [r, g, b] = peaks[layer]!;
		for (let x = 0; x < WIDTH; x++) {
			const top = ridge[x]!;
			const gully = Math.sin(x / 23 + layer * 1.7) * 0.32 + Math.sin(x / 61 + layer * 0.6) * 0.42;
			for (let y = Math.max(0, Math.floor(top) - 10); y < HEIGHT; y++) {
				const depth = y - top;
				const at = (y * WIDTH + x) * 4;
				if (depth < 0) {
					// Loose grains above the crest soften its edge.
					if (random() < 0.16 * Math.exp(depth / 3.2)) data.set([r, g, b, layer === 0 ? 190 : 255], at);
					continue;
				}
				let [red, green, blue] = [r, g, b];
				if (random() < 0.62 * Math.exp(-depth / 105)) {
					const lit = gully + Math.sin((x + depth * 0.55) / 17) * 0.22 + random() * 0.95 > depth / 170;
					const amount = (lit ? light : shade) * random();
					red += ((lit ? (dark ? 200 : 255) : 0) - red) * amount;
					green += ((lit ? (dark ? 220 : 255) : 20) - green) * amount;
					blue += ((lit ? 255 : 150) - blue) * amount;
				}
				data.set([red, green, blue, 255], at);
			}
		}
	});
	return image;
}

/** The scene in the colours `--ascend-peak-1` to `-6` have on `element` now, as an image's address to revoke. */
export async function sceneOf(element: HTMLElement): Promise<string | undefined> {
	const canvas = document.createElement("canvas");
	canvas.width = WIDTH;
	canvas.height = HEIGHT;
	const context = canvas.getContext("2d", { willReadFrequently: true });
	if (context === null) return undefined;
	const probe = document.createElement("span");
	probe.hidden = true;
	element.append(probe);
	const peaks = Array.from({ length: PEAKS }, (_, at): Rgb => {
		probe.style.color = `var(--ascend-peak-${at + 1})`;
		// A painted pixel turns any colour notation into its channels.
		context.fillStyle = getComputedStyle(probe).color;
		context.fillRect(0, 0, 1, 1);
		const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
		return [r, g, b];
	});
	probe.remove();
	const dark = getComputedStyle(element).colorScheme.startsWith("dark") || luminance(peaks[0]!) < 90;
	context.putImageData(paint(peaks, dark), 0, 0);
	const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.86));
	return blob === null ? undefined : URL.createObjectURL(blob);
}

const luminance = ([r, g, b]: Rgb) => 0.3 * r + 0.6 * g + 0.1 * b;
