import type { CreateSurface, Surface } from "@features/tube/surface";

import {
  DEFAULT_MAX_SIDE,
  ANDROID_MAX_PIXELS,
  DESKTOP_MAX_PIXELS,
  MAX_SIDE,
  MOBILE_MAX_PIXELS,
  detectMaxSide,
  fits,
  fittingResolution,
  maxExportSize,
  maxPixels,
} from "@features/tube/limits";
import { RESOLUTIONS } from "@features/tube/render";
import { describe, expect, it, vi } from "vite-plus/test";

function surfaces(max: number): CreateSurface {
  return (width, height) => {
    const backed = width <= max;
    return {
      width,
      height,
      getContext: () => ({
        fillStyle: "",
        fillRect: vi.fn(),
        clearRect: vi.fn(),
        getImageData: () => ({
          data: new Uint8ClampedArray(backed ? [255, 255, 255, 255] : [0, 0, 0, 0]),
        }),
      }),
    } as unknown as Surface;
  };
}

describe("detectMaxSide", () => {
  it("finds the largest canvas the browser backs", () => {
    expect(detectMaxSide(surfaces(1000))).toBe(1000);
    expect(detectMaxSide(surfaces(MAX_SIDE))).toBe(MAX_SIDE);
  });

  it("falls back when even a one pixel canvas cannot be backed", () => {
    expect(detectMaxSide(surfaces(0))).toBe(DEFAULT_MAX_SIDE);
  });
});

describe("maxPixels", () => {
  it("uses conservative pixel budgets by platform", () => {
    expect(maxPixels("Mozilla/5.0 (Windows NT 10.0) Chrome/156")).toBe(DESKTOP_MAX_PIXELS);
    expect(maxPixels("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe(
      MOBILE_MAX_PIXELS,
    );
    expect(maxPixels("Mozilla/5.0 (Linux; Android 15) Chrome/156")).toBe(ANDROID_MAX_PIXELS);
  });
});

describe("maxExportSize", () => {
  const desktop = { maxSide: MAX_SIDE, maxPixels: DESKTOP_MAX_PIXELS };

  it("offers the three times size when it fits", () => {
    expect(maxExportSize(4096, 3026, desktop)).toEqual({ width: 12288, height: 9078 });
    expect(maxExportSize(100, 100, desktop)).toEqual({ width: 300, height: 300 });
  });

  it("shrinks wide images to the area budget without exceeding the side limit", () => {
    const size = maxExportSize(30000, 2000, desktop);

    expect(size.width).toBeLessThanOrEqual(MAX_SIDE);
    expect(size.width * size.height).toBeLessThanOrEqual(DESKTOP_MAX_PIXELS);
    expect(size.width).toBeGreaterThan(30000);
  });

  it("shrinks tall images to the area budget", () => {
    const size = maxExportSize(40000, 30000, desktop);

    expect(size.width * size.height).toBeLessThanOrEqual(DESKTOP_MAX_PIXELS);
    expect(size.width).toBeLessThan(40000);
  });
});

describe("fits", () => {
  it("accepts sizes within both dimensions", () => {
    expect(fits({ width: 10, height: 20 }, { width: 10, height: 20 })).toBe(true);
    expect(fits({ width: 11, height: 20 }, { width: 10, height: 20 })).toBe(false);
    expect(fits({ width: 10, height: 21 }, { width: 10, height: 20 })).toBe(false);
  });
});

describe("fittingResolution", () => {
  it("picks the largest resolution that fits the limit", () => {
    expect(fittingResolution(4096, 3026, { width: 12288, height: 9078 })).toBe(RESOLUTIONS[0]);
    expect(fittingResolution(4096, 3026, { width: 4096, height: 3026 })).toBe(RESOLUTIONS[1]);
    expect(fittingResolution(4096, 3026, { width: 2048, height: 1513 })).toBe(RESOLUTIONS[2]);
  });

  it("returns nothing when even the smallest resolution is too large", () => {
    expect(fittingResolution(4096, 3026, { width: 100, height: 100 })).toBeNull();
  });
});
