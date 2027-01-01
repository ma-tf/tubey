import { grainPlacement, grainRect } from "@features/tube/triads";
import { describe, expect, it } from "vite-plus/test";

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
