import type { TriadOptions } from "@features/tube/triads";

import { ALL_STAGES } from "@features/tube/stages";
import { GlLostError, grainPlacement, grainRect, paintTriads } from "@features/tube/triads";
import { describe, expect, it, vi } from "vite-plus/test";

describe("grainRect", () => {
  it("covers the sample grid and centres the grain", () => {
    expect(grainRect(200, 100, { width: 100, height: 100 })).toEqual({
      x: 0,
      y: -50,
      width: 200,
      height: 200,
    });
  });
});

describe("grainPlacement", () => {
  const grain = { width: 100, height: 100 };

  it("centres the Grain unflipped for a Still", () => {
    expect(grainPlacement(200, 100, grain)).toEqual({
      ...grainRect(200, 100, grain),
      flipX: false,
      flipY: false,
    });
  });

  it("places the Grain the same way each time a Frame is drawn", () => {
    expect(grainPlacement(200, 100, grain, 42)).toEqual(grainPlacement(200, 100, grain, 42));
  });

  it("still covers the whole sample grid wherever a Frame puts it", () => {
    for (let seed = 0; seed < 500; seed += 1) {
      const placed = grainPlacement(200, 100, grain, seed);
      expect(placed.x).toBeLessThanOrEqual(0);
      expect(placed.y).toBeLessThanOrEqual(0);
      expect(placed.x + placed.width).toBeGreaterThanOrEqual(200);
      expect(placed.y + placed.height).toBeGreaterThanOrEqual(100);
    }
  });

  it("moves the Grain between neighbouring Frames and uses every flip", () => {
    const placed = Array.from({ length: 200 }, (_, seed) => grainPlacement(200, 100, grain, seed));
    const spots = new Set(placed.map(({ x, y, width }) => `${x}:${y}:${width}`));
    const flips = new Set(placed.map(({ flipX, flipY }) => `${flipX}:${flipY}`));

    expect(spots.size).toBe(200);
    expect(flips.size).toBe(4);
  });
});

describe("paintTriads with WebGL", () => {
  const context = () =>
    new Proxy(
      {},
      {
        get: (_target, name) =>
          name === "getImageData"
            ? (_x: number, _y: number, width: number, height: number) => ({
                width,
                height,
                data: new Uint8ClampedArray(width * height * 4),
              })
            : () => undefined,
        set: () => true,
      },
    );
  const createSurface = (width: number, height: number) =>
    ({ width, height, getContext: context }) as unknown as OffscreenCanvas;
  const options = (more: Partial<TriadOptions>): TriadOptions => ({
    source: { width: 2, height: 2 } as unknown as ImageBitmap,
    grain: undefined,
    width: 6,
    height: 6,
    pixelScale: 1,
    createSurface,
    isStale: () => false,
    readback: true,
    stages: { ...ALL_STAGES, glow: false },
    ...more,
  });
  const lit = createSurface(6, 6);

  it("uses the picture WebGL draws", async () => {
    const gl = { render: vi.fn(() => lit), fits: () => true };

    await expect(paintTriads(createSurface(1, 1), options({ gl, glRequired: true }))).resolves.toBe(
      lit,
    );
  });

  it("paints without WebGL when WebGL draws nothing", async () => {
    const gl = { render: vi.fn(() => null), fits: () => true };
    const target = createSurface(1, 1);

    await expect(paintTriads(target, options({ gl }))).resolves.toBe(target);
  });

  it("fails instead where WebGL is required and draws nothing", async () => {
    const gl = { render: vi.fn(() => null), fits: () => true };

    await expect(
      paintTriads(createSurface(1, 1), options({ gl, glRequired: true })),
    ).rejects.toBeInstanceOf(GlLostError);
  });

  it("still paints without WebGL where the picture is too large for WebGL", async () => {
    const gl = { render: vi.fn(() => null), fits: () => false };
    const target = createSurface(1, 1);

    await expect(paintTriads(target, options({ gl, glRequired: true }))).resolves.toBe(target);
  });

  it("paints without WebGL where there is no context, required or not", async () => {
    const target = createSurface(1, 1);

    await expect(paintTriads(target, options({ gl: null, glRequired: true }))).resolves.toBe(
      target,
    );
  });
});
