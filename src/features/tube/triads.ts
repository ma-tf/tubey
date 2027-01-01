import type { TriadGl } from "@features/tube/gl";
import type { TriadGrid } from "@features/tube/layout";
import type { Stages } from "@features/tube/stages";
import type { Canvas2D, CreateSurface, Size, Surface } from "@features/tube/surface";

import grainUrl from "@assets/grain.avif";
import { glowBlur, glowPass } from "@features/tube/glow";
import { sampleIndex, tone, triadCentre, triadGrid } from "@features/tube/layout";
import { tubeProjector } from "@features/tube/project";
import { ALL_STAGES, stagesKey } from "@features/tube/stages";
import { context2d, nextTask } from "@features/tube/surface";

export const GRAIN_SRC = new URL(grainUrl, import.meta.url).href;

const SLICE_MS = 40;

export type TriadOptions = {
  source: CanvasImageSource;
  grain: ImageBitmap | undefined;
  width: number;
  height: number;
  pixelScale: number;
  createSurface: CreateSurface;
  isStale: () => boolean;
  readback: boolean;
  gl?: TriadGl | null | undefined;
  stages?: Stages | undefined;
};

type Dot = (x: number, y: number, radius: number, colour: string) => void;

export function grainRect(columns: number, rows: number, grain: Size) {
  const factor = Math.max(1, columns / grain.width, rows / grain.height);
  const width = grain.width * factor;
  const height = grain.height * factor;
  return { x: (columns - width) / 2, y: (rows - height) / 2, width, height };
}

const sampleCache = new WeakMap<
  object,
  { grain: ImageBitmap | undefined; key: string; samples: Surface }
>();

function drawSamples({ source, grain, createSurface }: TriadOptions, grid: TriadGrid) {
  const { sampleColumns, sampleRows } = grid;
  const key = `${sampleColumns}x${sampleRows}`;
  const cached = sampleCache.get(source);
  if (cached?.key === key && cached.grain === grain) return cached.samples;
  const samples = createSurface(sampleColumns, sampleRows);
  const context = context2d(samples, true);
  if (!context) return null;
  context.drawImage(source, 0, 0, sampleColumns, sampleRows);
  if (grain) {
    const rect = grainRect(sampleColumns, sampleRows, grain);
    context.globalCompositeOperation = "screen";
    context.drawImage(grain, rect.x, rect.y, rect.width, rect.height);
  }
  sampleCache.set(source, { grain, key, samples });
  return samples;
}

function dotPainter(context: Canvas2D, grid: TriadGrid, tilt: boolean): Dot {
  const project = tubeProjector(grid.width, grid.height, tilt);
  const placement = { x: 0, y: 0, scale: 1 };
  return (x, y, radius, colour) => {
    project(x, y, placement);
    context.fillStyle = colour;
    context.beginPath();
    context.arc(placement.x, placement.y, radius * placement.scale, 0, Math.PI * 2);
    context.fill();
  };
}

function paintRow(
  context: Canvas2D,
  dot: Dot,
  input: ArrayLike<number>,
  grid: TriadGrid,
  row: number,
  toned: boolean,
) {
  const { cell } = grid;
  const spread = cell * 0.29;
  const radius = cell * 0.28;
  for (let column = 0; column < grid.columns; column += 1) {
    const { x, y } = triadCentre(row, column, cell);
    const redIn = input[sampleIndex(x - spread, y - spread, grid)] ?? 0;
    const greenIn = input[sampleIndex(x + spread, y - spread, grid) + 1] ?? 0;
    const blueIn = input[sampleIndex(x, y + spread, grid) + 2] ?? 0;
    const luma = 0.2126 * redIn + 0.7152 * greenIn + 0.0722 * blueIn;
    const red = toned ? tone(redIn, luma) : redIn;
    const green = toned ? tone(greenIn, luma) : greenIn;
    const blue = toned ? tone(blueIn, luma) : blueIn;
    if (red === 0 && green === 0 && blue === 0) continue;
    context.globalAlpha = 0.5;
    dot(x, y, cell * 0.5, `rgb(${red} ${green} ${blue})`);
    context.globalAlpha = 1;
    if (red !== 0) dot(x - spread, y - spread, radius, `rgb(${red} 0 0)`);
    if (green !== 0) dot(x + spread, y - spread, radius, `rgb(0 ${green} 0)`);
    if (blue !== 0) dot(x, y + spread, radius, `rgb(0 0 ${blue})`);
  }
}

async function paintCanvas(
  target: Surface,
  samples: Surface,
  grid: TriadGrid,
  options: TriadOptions,
): Promise<Surface | null> {
  const { sampleColumns, sampleRows, width, height } = grid;
  const input = context2d(samples, true)?.getImageData(0, 0, sampleColumns, sampleRows).data ?? [];
  target.width = width;
  target.height = height;
  const context = context2d(target, options.readback);
  if (!context) return null;
  context.fillStyle = "#000";
  context.fillRect(0, 0, width, height);
  context.globalCompositeOperation = "lighter";
  const stages = options.stages ?? ALL_STAGES;
  const dot = dotPainter(context, grid, stages.tilt);
  let sliceStart = performance.now();
  for (let row = 0; row < grid.rows; row += 1) {
    paintRow(context, dot, input, grid, row, stages.tone);
    if (performance.now() - sliceStart < SLICE_MS) continue;
    await nextTask();
    if (options.isStale()) return null;
    sliceStart = performance.now();
  }
  context.globalCompositeOperation = "source-over";
  await nextTask();
  if (options.isStale()) return null;
  if (stages.glow) glowPass(target, options.pixelScale, options.createSurface, options.readback);
  return target;
}

const litCache = new WeakMap<Surface, { key: string; lit: Surface }>();

export async function paintTriads(target: Surface, options: TriadOptions): Promise<Surface | null> {
  const grid = triadGrid(options.width, options.height, options.pixelScale);
  const samples = drawSamples(options, grid);
  if (!samples) return null;
  await nextTask();
  if (options.isStale()) return null;
  const stages = options.stages ?? ALL_STAGES;
  const lit = options.gl?.render(samples, grid, glowBlur(options.pixelScale), stages);
  if (lit) return options.isStale() ? null : lit;
  const key = JSON.stringify([grid, stagesKey(stages)]);
  const kept = options.readback ? undefined : litCache.get(samples);
  if (kept?.key === key) return kept.lit;
  const painted = await paintCanvas(target, samples, grid, options);
  if (painted && !options.readback) litCache.set(samples, { key, lit: painted });
  return painted;
}
