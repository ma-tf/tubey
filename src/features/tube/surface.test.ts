import type { Surface } from "@features/tube/surface";

import { surfaceToBlob } from "@features/tube/surface";
import { describe, expect, it } from "vite-plus/test";

function encoder(produces: string) {
  return {
    convertToBlob: async () => new Blob(["data"], { type: produces }),
  } as unknown as Surface;
}

describe("surfaceToBlob", () => {
  it("returns a blob of the requested type", async () => {
    const blob = await surfaceToBlob(encoder("image/webp"), "image/webp");

    expect(blob?.type).toBe("image/webp");
  });

  it("rejects the PNG a browser substitutes for a type it cannot encode", async () => {
    expect(await surfaceToBlob(encoder("image/png"), "image/avif")).toBeNull();
  });
});
