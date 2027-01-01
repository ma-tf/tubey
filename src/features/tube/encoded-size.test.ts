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

function webp(chunk: string, length: number, write: (view: DataView) => void) {
  const bytes = new Uint8Array(length);
  const encoder = new TextEncoder();
  bytes.set(encoder.encode("RIFF"));
  bytes.set(encoder.encode("WEBP"), 8);
  bytes.set(encoder.encode(chunk), 12);
  write(new DataView(bytes.buffer));
  return new Blob([bytes], { type: "image/webp" });
}

function lossyWebp(width: number, height: number) {
  return webp("VP8 ", 30, (view) => {
    view.setUint16(26, width, true);
    view.setUint16(28, height, true);
  });
}

describe("encodedSize", () => {
  it("reads PNG, JPEG and WebP dimensions from the header", async () => {
    await expect(encodedSize(png(12288, 9078))).resolves.toEqual({ width: 12288, height: 9078 });
    await expect(encodedSize(jpeg(4096, 3026))).resolves.toEqual({ width: 4096, height: 3026 });
    await expect(encodedSize(lossyWebp(3240, 2160))).resolves.toEqual({
      width: 3240,
      height: 2160,
    });
  });

  it("reads extended and lossless WebP headers", async () => {
    const lossless = webp("VP8L", 30, (view) => {
      view.setUint32(21, ((2160 - 1) << 14) | (3240 - 1), true);
    });
    const extended = webp("VP8X", 34, (view) => {
      view.setUint32(24, 3240 - 1, true);
      view.setUint32(27, 2160 - 1, true);
    });

    await expect(encodedSize(lossless)).resolves.toEqual({ width: 3240, height: 2160 });
    await expect(encodedSize(extended)).resolves.toEqual({ width: 3240, height: 2160 });
  });

  it("returns nothing for unknown or empty files", async () => {
    await expect(encodedSize(new Blob(["not an image"]))).resolves.toBeNull();
    await expect(encodedSize(new Blob([]))).resolves.toBeNull();
  });
});
