import type { Surface } from "@features/tube/surface";

import {
  bitmapOf,
  canvasBacked,
  decodeBitmap,
  loadBitmap,
  loadFile,
  surfaceToBlob,
} from "@features/tube/surface";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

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

describe("loading and decoding a texture file", () => {
  const bitmap = { width: 4, height: 3 } as ImageBitmap;

  function stubbed(response: { ok: boolean; blob: () => Promise<Blob> } | Error) {
    const decode = vi.fn(async (..._given: unknown[]) => bitmap);
    const fetched = vi.fn(async (..._given: unknown[]) => {
      if (response instanceof Error) throw response;
      return response;
    });
    vi.stubGlobal("createImageBitmap", decode);
    vi.stubGlobal("fetch", fetched);
    return { decode, fetched };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("decodes a file with no options, so every decode of it gives the same texture", async () => {
    const { decode } = stubbed(new Error("unused"));
    const file = new Blob(["grain"]);

    await expect(decodeBitmap(file)).resolves.toBe(bitmap);

    expect(decode.mock.calls).toEqual([[file]]);
  });

  it("loads a texture by fetching its file and decoding it the same way", async () => {
    const file = new Blob(["grain"]);
    const { decode } = stubbed({ ok: true, blob: async () => file });

    await expect(loadFile("/grain.avif")).resolves.toBe(file);
    await expect(loadBitmap("/grain.avif")).resolves.toBe(bitmap);

    expect(decode.mock.calls).toEqual([[file]]);
  });

  it("has no file and no texture where the file cannot be fetched", async () => {
    const { decode } = stubbed({ ok: false, blob: async () => new Blob() });

    await expect(loadFile("/grain.avif")).resolves.toBeUndefined();
    await expect(loadBitmap("/grain.avif")).resolves.toBeUndefined();
    stubbed(new TypeError("offline"));
    await expect(loadFile("/grain.avif")).resolves.toBeUndefined();

    expect(decode).not.toHaveBeenCalled();
  });

  it("has no texture where there is no file or the file does not decode", async () => {
    const { decode } = stubbed(new Error("unused"));
    decode.mockRejectedValue(new Error("The source image could not be decoded"));

    await expect(bitmapOf(undefined)).resolves.toBeUndefined();
    await expect(bitmapOf(new Blob(["broken"]))).resolves.toBeUndefined();
  });
});
