import {
  applyHomography,
  tubeHomography,
  tubeProjector,
  invertHomography,
  type Placement,
  type Projector,
} from "@features/tube/project";
import { describe, expect, it } from "vite-plus/test";

const place = (project: Projector, x: number, y: number): Placement => {
  const out = { x: 0, y: 0, scale: 0 };
  project(x, y, out);
  return out;
};

describe("tubeProjector", () => {
  it("keeps the centre in place under the tube tilt", () => {
    const out = place(tubeProjector(600, 400), 300, 200);

    expect(out.x).toBeCloseTo(300);
    expect(out.y).toBeCloseTo(200);
    expect(out.scale).toBeCloseTo(1);
  });

  it("brings the right and bottom edges closer and pushes the left and top away", () => {
    const project = tubeProjector(600, 400);
    const topLeft = place(project, 0, 0);
    const topRight = place(project, 600, 0);
    const bottomLeft = place(project, 0, 400);
    const bottomRight = place(project, 600, 400);

    expect(topRight.scale).toBeGreaterThan(topLeft.scale);
    expect(bottomLeft.scale).toBeGreaterThan(topLeft.scale);
    expect(bottomRight.scale).toBeGreaterThan(1);
    expect(topLeft.scale).toBeLessThan(1);
    expect(bottomRight.x).toBeGreaterThan(600);
    expect(bottomRight.y).toBeGreaterThan(400);
    expect(topLeft.x).toBeLessThan(0);
    expect(topLeft.y).toBeLessThan(0);
  });
});

describe("homography", () => {
  it("maps points back to where they came from through its inverse", () => {
    const forward = tubeHomography(800);
    const inverse = invertHomography(forward);
    const there = { x: 0, y: 0, scale: 1 };
    const back = { x: 0, y: 0, scale: 1 };
    for (const [x, y] of [
      [0, 0],
      [-400, -300],
      [400, 300],
      [123, -77],
    ] as const) {
      applyHomography(forward, x, y, there);
      applyHomography(inverse, there.x, there.y, back);
      expect(back.x).toBeCloseTo(x, 6);
      expect(back.y).toBeCloseTo(y, 6);
    }
  });
});

describe("Tilt switched off", () => {
  it("leaves every point and size where it was", () => {
    const project = tubeProjector(600, 400, false);

    expect(place(project, 0, 0)).toEqual({ x: 0, y: 0, scale: 1 });
    expect(place(project, 600, 400)).toEqual({ x: 600, y: 400, scale: 1 });
    expect(place(project, 123, 45)).toEqual({ x: 123, y: 45, scale: 1 });
  });

  it("is its own inverse", () => {
    const flat = tubeHomography(600, false);

    expect(invertHomography(flat).map((value) => value + 0)).toEqual(flat);
  });
});
