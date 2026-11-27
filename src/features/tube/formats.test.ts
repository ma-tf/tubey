import type { Surface } from "@features/tube/surface";

import { formatFor, supportedTypes } from "@features/tube/formats";
import { describe, expect, it } from "vite-plus/test";

const surface = () => ({}) as Surface;

describe("supportedTypes", () => {
  it("adds the types a bundled library can encode without probing them", async () => {
    const types = await supportedTypes(
      async () => null,
      surface,
      (type) => type === "image/avif" || type === "image/jxl",
    );

    expect(types).toEqual(["image/avif", "image/jxl"]);
  });

  it("keeps only the types the browser can encode", async () => {
    const types = await supportedTypes(
      async (_, type) => {
        if (type === "image/jxl") throw new Error("unsupported");
        return type === "image/avif" ? null : new Blob([], { type });
      },
      surface,
      () => false,
    );

    expect(types).toEqual(["image/png", "image/jpeg", "image/webp"]);
  });
});

describe("formatFor", () => {
  it("names JPEG files with the jpg extension", () => {
    expect(formatFor("image/jpeg").extension).toBe("jpg");
  });
});
