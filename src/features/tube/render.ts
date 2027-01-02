import type { TriadGl } from "@features/tube/gl";
import type { Stages } from "@features/tube/stages";
import type { CreateSurface, Size, Surface } from "@features/tube/surface";

import { applyGlass } from "@features/tube/glass";
import { SOURCE_CELL } from "@features/tube/layout";
import { context2d, isOffscreen } from "@features/tube/surface";
import { paintTriads } from "@features/tube/triads";

export const COMPOSITION_SCALE = 3;
const MIN_CELL_PIXELS = 4;
const MAX_FLAT_WIDTH = 4096;
const LARGE_SIDE = 2000;
const CPU_EXPORT_PIXELS = 16_777_216;

export class SizeError extends Error {}

export function cpuExport(width: number, height: number): boolean {
  return width * height > CPU_EXPORT_PIXELS;
}

export type TriadsPath = "webgl" | "cpu";

export function exportPath(webgl: boolean, size: Size): TriadsPath {
  return webgl && !cpuExport(size.width, size.height) ? "webgl" : "cpu";
}

export const RESOLUTIONS = [
  { id: "original", label: "Original (3×)", scale: COMPOSITION_SCALE },
  { id: "downsampled", label: "Downsampled (1×)", scale: 1 },
  { id: "compact", label: "Compact (0.5×)", scale: 0.5 },
] as const;

export type Resolution = (typeof RESOLUTIONS)[number];

export type RenderInput = {
  picture: ImageBitmap;
  grain: ImageBitmap | undefined;
  width: number;
  height: number;
  unit: number;
  createSurface: CreateSurface;
  isStale: () => boolean;
  readback: boolean;
  gl?: TriadGl | null | undefined;
  glRequired?: boolean | undefined;
  stages: Stages;
  grainSeed?: number | undefined;
};

export function flatWidth(outputWidth: number, compositionWidth: number, cell: number): number {
  const resolved = Math.min((compositionWidth * MIN_CELL_PIXELS) / cell, MAX_FLAT_WIDTH);
  return Math.max(outputWidth, Math.round(resolved));
}

export function flatSize(output: Size, picture: Size): Size {
  const wide = flatWidth(output.width, picture.width * COMPOSITION_SCALE, SOURCE_CELL);
  return { width: wide, height: Math.max(1, Math.round((wide * picture.height) / picture.width)) };
}

export async function renderTube(target: Surface, input: RenderInput): Promise<boolean> {
  const width = input.picture.width * COMPOSITION_SCALE;
  const height = input.picture.height * COMPOSITION_SCALE;
  const flat = input.createSurface(1, 1);
  const { stages } = input;
  const gl = input.readback && cpuExport(input.width, input.height) ? null : input.gl;
  const painted = await paintTriads(flat, {
    gl,
    glRequired: input.glRequired,
    source: input.picture,
    grain: stages.grain ? input.grain : undefined,
    stages,
    grainSeed: input.grainSeed,
    width,
    height,
    pixelScale: flatWidth(input.width, width, SOURCE_CELL) / width,
    createSurface: input.createSurface,
    isStale: input.isStale,
    readback: input.readback,
  });
  if (!painted || input.isStale()) return false;
  target.width = input.width;
  target.height = input.height;
  const context = context2d(target, input.readback);
  if (!context) return false;
  context.imageSmoothingQuality = "high";
  context.drawImage(painted, 0, 0, input.width, input.height);
  if (stages.glass) applyGlass(context, input, input.unit, input.readback && isOffscreen(target));
  return true;
}

export type ExportFrame = Omit<RenderInput, "width" | "height" | "unit" | "readback"> & {
  size: { width: number; height: number; unit: number };
};

export async function renderExportFrame(
  render: (target: Surface, input: RenderInput) => Promise<boolean>,
  target: Surface,
  { size, ...frame }: ExportFrame,
): Promise<void> {
  const input = { ...frame, ...size, readback: true };
  if (input.isStale() || !(await render(target, input)) || input.isStale())
    throw new Error("The export did not render");
}

export function exportSize(naturalWidth: number, naturalHeight: number, scale: number) {
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
  };
}

export function isLargeSource(naturalWidth: number, naturalHeight: number): boolean {
  return Math.max(naturalWidth, naturalHeight) > LARGE_SIDE;
}

export function displaySize(naturalWidth: number, naturalHeight: number, available: Size) {
  const scale = Math.min(
    1,
    available.width / (naturalWidth * COMPOSITION_SCALE),
    available.height / (naturalHeight * COMPOSITION_SCALE),
  );
  const width = Math.max(1, Math.floor(naturalWidth * COMPOSITION_SCALE * scale));
  return { width, height: Math.max(1, Math.round((width * naturalHeight) / naturalWidth)) };
}
