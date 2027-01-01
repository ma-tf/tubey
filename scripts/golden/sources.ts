import catUrl from "@assets/examples/cat-original.avif";
import newyearUrl from "@assets/examples/newyear-original.avif";
import wikipetanUrl from "@assets/examples/wikipetan-original.avif";

type Colour = readonly [red: number, green: number, blue: number, alpha?: number];

type Paint = (x: number, y: number, width: number, height: number) => Colour;

type Synthetic = { width: number; height: number; paint: Paint };

type Photo = { width: number; height: number; url: string };

const BARS: readonly Colour[] = [
  [255, 255, 255],
  [255, 255, 0],
  [0, 255, 255],
  [0, 255, 0],
  [255, 0, 255],
  [255, 0, 0],
  [0, 0, 255],
  [0, 0, 0],
];

function hash(x: number, y: number): number {
  const mixed = Math.imul((x * 374761393 + y * 668265263) | 0, 1274126177);
  const folded = Math.imul(mixed ^ (mixed >>> 13), 1103515245);
  return (folded ^ (folded >>> 16)) >>> 0;
}

const bars: Paint = (x, y, width, height) => {
  if (y * 3 < height * 2) return BARS[Math.floor((x * 8) / width)] ?? [0, 0, 0];
  if (y * 6 < height * 5) return (x + y) % 2 === 0 ? [255, 255, 255] : [0, 0, 0];
  return x * 2 < width ? [0, 0, 0] : [255, 255, 255];
};

const gradient: Paint = (x, y, width, height) => [
  Math.floor((x * 255) / Math.max(1, width - 1)),
  Math.floor((y * 255) / Math.max(1, height - 1)),
  Math.floor(((x + y) * 255) / Math.max(1, width + height - 2)),
];

const noise: Paint = (x, y, width) => {
  if (x * 2 < width) return (x + y) % 2 === 0 ? [255, 255, 255] : [0, 0, 0];
  const value = hash(x, y);
  return [value & 255, (value >>> 8) & 255, (value >>> 16) & 255];
};

const alpha: Paint = (x, y, width, height) => {
  const [red, green, blue] = gradient(x, y, width, height);
  return [red, green, blue, x * 4 < width ? 0 : Math.floor((x * 255) / (width - 1))];
};

const scene: Paint = (x, y, width, height) => {
  const [red, green, blue] = gradient(x, y, width, height);
  const size = Math.max(4, Math.floor(Math.min(width, height) / 3));
  const dx = (x % (size * 3)) - size;
  const dy = (y % (size * 3)) - size;
  if (dx * dx + dy * dy < (size * size) / 4) return [255 - red, 255 - blue, green];
  if (y * 5 < height) return ((x >> 4) & 1) === 0 ? [255, 255, 255] : [0, 0, 0];
  if (y * 5 > height * 4) {
    const grit = hash(x, y) & 63;
    return [Math.min(255, red + grit), Math.min(255, green + grit), Math.min(255, blue + grit)];
  }
  return [red, green, blue];
};

const SYNTHETIC = {
  bars: { width: 64, height: 48, paint: bars },
  gradient: { width: 97, height: 61, paint: gradient },
  noise: { width: 128, height: 96, paint: noise },
  white: { width: 32, height: 32, paint: () => [255, 255, 255] },
  black: { width: 31, height: 33, paint: () => [0, 0, 0] },
  alpha: { width: 40, height: 40, paint: alpha },
  column: { width: 1, height: 37, paint: scene },
  row: { width: 53, height: 1, paint: scene },
  dot: { width: 1, height: 1, paint: () => [200, 120, 40] },
  tall: { width: 9, height: 600, paint: scene },
  sliver: { width: 7, height: 1500, paint: scene },
  wide: { width: 2100, height: 9, paint: scene },
  wider: { width: 2800, height: 5, paint: scene },
  small: { width: 320, height: 240, paint: scene },
  big: { width: 1900, height: 990, paint: scene },
  edge: { width: 1366, height: 1366, paint: scene },
} satisfies Record<string, Synthetic>;

const PHOTOS = {
  cat: { width: 1080, height: 720, url: catUrl },
  wikipetan: { width: 1080, height: 720, url: wikipetanUrl },
  newyear: { width: 1080, height: 720, url: newyearUrl },
} satisfies Record<string, Photo>;

export type SourceName = keyof typeof SYNTHETIC | keyof typeof PHOTOS;

export const SOURCES: Record<SourceName, { width: number; height: number }> = {
  ...SYNTHETIC,
  ...PHOTOS,
};

export const SOURCE_NAMES = Object.keys(SOURCES) as SourceName[];

const blobs = new Map<SourceName, Promise<Blob>>();

function synthesise({ width, height, paint }: Synthetic): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No 2D context for a synthetic source");
  const image = context.createImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [red, green, blue, opacity = 255] = paint(x, y, width, height);
      image.data.set([red, green, blue, opacity], (y * width + x) * 4);
    }
  }
  context.putImageData(image, 0, 0);
  return canvas.convertToBlob({ type: "image/png" });
}

async function download(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}: ${await response.text()}`);
  return response.blob();
}

export function sourceBlob(name: SourceName): Promise<Blob> {
  const cached = blobs.get(name);
  if (cached) return cached;
  const made =
    name in PHOTOS
      ? download(PHOTOS[name as keyof typeof PHOTOS].url)
      : synthesise(SYNTHETIC[name as keyof typeof SYNTHETIC]);
  blobs.set(name, made);
  return made;
}
