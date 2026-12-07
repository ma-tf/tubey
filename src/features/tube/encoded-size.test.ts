import { encodedSize } from "@features/tube/encoded-size";
import { describe, expect, it } from "vite-plus/test";

function png(width: number, height: number) {
  const bytes = new Uint8Array(24);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x89504e47);
  view.setUint32(4, 0x0d0a1a0a);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new Blob([bytes], { type: "image/png" });
}

function jpeg(width: number, height: number) {
  const bytes = new Uint8Array(20);
  const view = new DataView(bytes.buffer);
  bytes.set([0xff, 0xd8, 0xff, 0xc0]);
  view.setUint16(4, 17);
  bytes[6] = 8;
  view.setUint16(7, height);
  view.setUint16(9, width);
  return new Blob([bytes], { type: "image/jpeg" });
}

function webp(width: number, height: number) {
  const bytes = new Uint8Array(30);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("RIFF"));
  bytes.set(new TextEncoder().encode("WEBP"), 8);
  bytes.set(new TextEncoder().encode("VP8 "), 12);
  view.setUint16(26, width, true);
  view.setUint16(28, height, true);
  return new Blob([bytes], { type: "image/webp" });
}

describe("encodedSize", () => {
  it("reads PNG, JPEG and WebP dimensions from the header", async () => {
    await expect(encodedSize(png(12288, 9078))).resolves.toEqual({ width: 12288, height: 9078 });
    await expect(encodedSize(jpeg(4096, 3026))).resolves.toEqual({ width: 4096, height: 3026 });
    await expect(encodedSize(webp(3240, 2160))).resolves.toEqual({ width: 3240, height: 2160 });
  });

  it("reads extended and lossless WebP headers", async () => {
    const lossless = new Uint8Array(30);
    const losslessView = new DataView(lossless.buffer);
    lossless.set(new TextEncoder().encode("RIFF"));
    lossless.set(new TextEncoder().encode("WEBP"), 8);
    lossless.set(new TextEncoder().encode("VP8L"), 12);
    losslessView.setUint32(21, ((2160 - 1) << 14) | (3240 - 1), true);

    const extended = new Uint8Array(34);
    const extendedView = new DataView(extended.buffer);
    extended.set(new TextEncoder().encode("RIFF"));
    extended.set(new TextEncoder().encode("WEBP"), 8);
    extended.set(new TextEncoder().encode("VP8X"), 12);
    extendedView.setUint32(24, 3240 - 1, true);
    extendedView.setUint32(27, 2160 - 1, true);

    await expect(encodedSize(new Blob([lossless]))).resolves.toEqual({
      width: 3240,
      height: 2160,
    });
    await expect(encodedSize(new Blob([extended]))).resolves.toEqual({
      width: 3240,
      height: 2160,
    });
  });

  it("returns nothing for unknown or empty files", async () => {
    await expect(encodedSize(new Blob(["not an image"]))).resolves.toBeNull();
    await expect(encodedSize(new Blob([]))).resolves.toBeNull();
  });
});
