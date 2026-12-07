import type { Surface } from "@features/tube/surface";

import { canvasBacked, surfaceToBlob } from "@features/tube/surface";
import { describe, expect, it, vi } from "vite-plus/test";

function encoder(produces: string) {
  return {
    convertToBlob: async () => new Blob(["data"], { type: produces }),
  } as unknown as Surface;
}

function canvas(data: number[], width = 10, height = 10) {
  return {
    width,
    height,
    getContext: () => ({
      fillStyle: "",
      fillRect: vi.fn(),
      clearRect: vi.fn(),
      getImageData: () => ({ data: new Uint8ClampedArray(data) }),
    }),
  } as unknown as Surface;
}

describe("canvasBacked", () => {
  it("accepts a canvas that keeps paint in all four corners", () => {
    expect(canvasBacked(canvas([255, 255, 255, 255]))).toBe(true);
  });

  it("rejects a canvas that loses the corners", () => {
    expect(canvasBacked(canvas([0, 0, 0, 0]))).toBe(false);
  });

  it("rejects empty and unavailable canvases", () => {
    expect(canvasBacked(canvas([255, 255, 255, 255], 0, 0))).toBe(false);
    expect(canvasBacked({ width: 10, height: 10 } as unknown as Surface)).toBe(false);
  });
});

describe("surfaceToBlob", () => {
  it("returns a blob of the requested type", async () => {
    const blob = await surfaceToBlob(encoder("image/webp"), "image/webp");

    expect(blob?.type).toBe("image/webp");
  });

  it("rejects the PNG a browser substitutes for a type it cannot encode", async () => {
    expect(await surfaceToBlob(encoder("image/png"), "image/avif")).toBeNull();
  });
});
