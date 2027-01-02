import type { TriadGl } from "@features/tube/gl";
import type { TriadGrid } from "@features/tube/layout";
import type { Stages } from "@features/tube/stages";
import type { Canvas2D, CreateSurface, Size, Surface } from "@features/tube/surface";

import grainUrl from "@assets/grain.avif";
import { glowBlur, glowPass } from "@features/tube/glow";
import { sampleIndex, tone, triadCentre, triadGrid } from "@features/tube/layout";
import { tubeProjector } from "@features/tube/project";
import { triadPaintKey } from "@features/tube/stages";
import { context2d, nextTask } from "@features/tube/surface";

export const GRAIN_SRC = new URL(grainUrl, import.meta.url).href;

const SLICE_MS = 40;

export class GlLostError extends Error {
  constructor() {
    super("WebGL stopped working while the video was being exported");
  }
}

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
  glRequired?: boolean | undefined;
  stages: Stages;
  grainSeed?: number | undefined;
};

type Dot = (x: number, y: number, radius: number, colour: string) => void;

export function grainRect(columns: number, rows: number, grain: Size) {
  const factor = Math.max(1, columns / grain.width, rows / grain.height);
  const width = grain.width * factor;
  const height = grain.height * factor;
  return { x: (columns - width) / 2, y: (rows - height) / 2, width, height };
}

const GRAIN_MAX_EXTRA_ZOOM = 0.5;

function seededRandom(seed: number) {
  let state = Math.imul(seed | 0, 0x9e3779b1) ^ 0x85ebca6b;
  return () => {
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d);
    state = Math.imul(state ^ (state >>> 12), 0x297a2d39);
    state ^= state >>> 15;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

export function grainPlacement(columns: number, rows: number, grain: Size, seed?: number) {
  const rect = grainRect(columns, rows, grain);
  if (seed === undefined) return { ...rect, flipX: false, flipY: false };
  const next = seededRandom(seed);
  const zoom = 1 + next() * GRAIN_MAX_EXTRA_ZOOM;
  const width = rect.width * zoom;
  const height = rect.height * zoom;
  return {
    x: (columns - width) * next(),
    y: (rows - height) * next(),
    width,
    height,
    flipX: next() < 0.5,
    flipY: next() < 0.5,
  };
}

const sampleCache = new WeakMap<
  object,
  { grain: ImageBitmap | undefined; key: string; samples: Surface }
>();

function drawSamples({ source, grain, grainSeed, createSurface }: TriadOptions, grid: TriadGrid) {
  const { sampleColumns, sampleRows } = grid;
  const key = `${sampleColumns}x${sampleRows}:${grain ? (grainSeed ?? "") : ""}`;
  const cached = sampleCache.get(source);
  if (cached?.key === key && cached.grain === grain) return cached.samples;
  const samples = createSurface(sampleColumns, sampleRows);
  const context = context2d(samples, true);
  if (!context) return null;
  context.drawImage(source, 0, 0, sampleColumns, sampleRows);
  if (grain) {
    const placed = grainPlacement(sampleColumns, sampleRows, grain, grainSeed);
    context.globalCompositeOperation = "screen";
    if (placed.flipX || placed.flipY) {
      context.translate(placed.flipX ? sampleColumns : 0, placed.flipY ? sampleRows : 0);
      context.scale(placed.flipX ? -1 : 1, placed.flipY ? -1 : 1);
    }
    context.drawImage(grain, placed.x, placed.y, placed.width, placed.height);
    context.setTransform(1, 0, 0, 1, 0, 0);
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
  const { stages } = options;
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
  const { stages } = options;
  const lit = options.gl?.render(samples, grid, glowBlur(options.pixelScale), stages);
  if (lit) return options.isStale() ? null : lit;
  if (options.glRequired && options.gl?.fits(grid)) throw new GlLostError();
  const key = JSON.stringify([grid, triadPaintKey(stages)]);
  const kept = options.readback ? undefined : litCache.get(samples);
  if (kept?.key === key) return kept.lit;
  const painted = await paintCanvas(target, samples, grid, options);
  if (painted && !options.readback) litCache.set(samples, { key, lit: painted });
  return painted;
}
