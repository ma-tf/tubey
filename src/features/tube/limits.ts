import type { CreateSurface } from "@features/tube/surface";

import { COMPOSITION_SCALE, RESOLUTIONS, exportSize } from "@features/tube/render";
import { canvasBacked, documentSurface } from "@features/tube/surface";

export const DEFAULT_MAX_SIDE = 16_384;
export const DESKTOP_MAX_PIXELS = 268_435_456;
export const MOBILE_MAX_PIXELS = 16_777_216;
export const ANDROID_MAX_PIXELS = 117_418_896;
export const MAX_SIDE = 65_535;

export type ExportLimits = { maxSide: number; maxPixels: number };

export type ExportSize = { width: number; height: number };

export function fits(size: ExportSize, limit: ExportSize): boolean {
  return size.width <= limit.width && size.height <= limit.height;
}

export function fittingResolution(width: number, height: number, limit: ExportSize) {
  return RESOLUTIONS.find((option) => fits(exportSize(width, height, option.scale), limit)) ?? null;
}

export function maxPixels(
  agent = typeof navigator === "undefined" ? "" : navigator.userAgent,
): number {
  if (/iPhone|iPad|iPod/i.test(agent)) return MOBILE_MAX_PIXELS;
  if (/Android/i.test(agent)) return ANDROID_MAX_PIXELS;
  return DESKTOP_MAX_PIXELS;
}

export function detectMaxSide(createSurface: CreateSurface = documentSurface): number {
  const backed = (width: number) => {
    const surface = createSurface(width, 1);
    const result = canvasBacked(surface);
    surface.width = 0;
    surface.height = 0;
    return result;
  };

  if (!backed(1)) return DEFAULT_MAX_SIDE;

  let low = 1;
  let high = MAX_SIDE;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (backed(middle)) low = middle;
    else high = middle - 1;
  }
  return low;
}

export function maxExportSize(width: number, height: number, limits: ExportLimits): ExportSize {
  const side = limits.maxSide / Math.max(width, height);
  const area = Math.sqrt(limits.maxPixels / (width * height));
  const scale = Math.min(COMPOSITION_SCALE, side, area);
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  };
}
