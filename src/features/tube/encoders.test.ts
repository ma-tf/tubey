import type { Codecs } from "@features/tube/encoders";
import type { Surface } from "@features/tube/surface";

import { encodeImage } from "@features/tube/encoders";
import { describe, expect, it, vi } from "vite-plus/test";

const pixels = { width: 8, height: 6 };

function canvas(produces: string) {
  const getImageData = vi.fn(() => pixels);
  const surface = {
    width: 8,
    height: 6,
    convertToBlob: async () => new Blob(["native"], { type: produces }),
    getContext: () => ({ getImageData }),
  } as unknown as Surface;
  return { surface, getImageData };
}

function codecs(encode: () => Promise<ArrayBuffer>) {
  const reset = vi.fn(async () => undefined);
  const load = vi.fn(async () => ({ encode, reset }));
  return { map: { "image/jxl": load } satisfies Codecs, load, reset };
}

describe("encodeImage", () => {
  it("uses the browser's encoder when it has one", async () => {
    const { map, load } = codecs(async () => new ArrayBuffer(1));
    const blob = await encodeImage(canvas("image/jxl").surface, "image/jxl", map);

    expect(await blob?.text()).toBe("native");
    expect(load).not.toHaveBeenCalled();
  });

  it("falls back to the library at the full size of the image", async () => {
    const { map } = codecs(async () => new ArrayBuffer(3));
    const { surface, getImageData } = canvas("image/png");
    const blob = await encodeImage(surface, "image/jxl", map);

    expect(getImageData).toHaveBeenCalledWith(0, 0, 8, 6);
    expect([blob?.type, blob?.size]).toEqual(["image/jxl", 3]);
  });

  it("resets the library after a crash and reports the error", async () => {
    const { map, reset } = codecs(async () => {
      throw new Error("Aborted()");
    });

    await expect(encodeImage(canvas("image/png").surface, "image/jxl", map)).rejects.toThrow(
      "Aborted()",
    );
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("returns nothing for a type neither can produce", async () => {
    expect(await encodeImage(canvas("image/png").surface, "image/webp", {})).toBeNull();
  });
});
