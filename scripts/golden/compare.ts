import type { Image } from "#golden/png.ts";

export type Difference = {
  pixels: number;
  maxDelta: number;
  box: { left: number; top: number; right: number; bottom: number };
  share: number;
};

export function compareImages(expected: Image, actual: Image): Difference | string | null {
  if (expected.width !== actual.width || expected.height !== actual.height)
    return `size ${actual.width}x${actual.height}, expected ${expected.width}x${expected.height}`;
  const { width, height } = expected;
  const box = { left: width, top: height, right: -1, bottom: -1 };
  let pixels = 0;
  let maxDelta = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      let delta = 0;
      for (let channel = 0; channel < 4; channel += 1)
        delta = Math.max(
          delta,
          Math.abs((expected.data[at + channel] ?? 0) - (actual.data[at + channel] ?? 0)),
        );
      if (delta === 0) continue;
      pixels += 1;
      maxDelta = Math.max(maxDelta, delta);
      box.left = Math.min(box.left, x);
      box.top = Math.min(box.top, y);
      box.right = Math.max(box.right, x);
      box.bottom = Math.max(box.bottom, y);
    }
  }
  return pixels === 0 ? null : { pixels, maxDelta, box, share: pixels / (width * height) };
}

export function differenceImage(expected: Image, actual: Image): Image {
  const data = Buffer.alloc(expected.data.length);
  for (let at = 0; at < data.length; at += 4) {
    let delta = 0;
    for (let channel = 0; channel < 4; channel += 1)
      delta = Math.max(
        delta,
        Math.abs((expected.data[at + channel] ?? 0) - (actual.data[at + channel] ?? 0)),
      );
    const level = delta === 0 ? 0 : Math.min(255, 64 + delta * 8);
    data.set([level, delta === 0 ? 0 : 32, delta === 0 ? 0 : 32, 255], at);
  }
  return { width: expected.width, height: expected.height, data };
}

export function describeDifference(difference: Difference | string): string {
  if (typeof difference === "string") return difference;
  const { pixels, maxDelta, box, share } = difference;
  return `${pixels} pixels differ (${(share * 100).toFixed(3)}%), max channel delta ${maxDelta}, box x ${box.left}..${box.right} y ${box.top}..${box.bottom}`;
}
