import type { ImageType } from "@features/tube/formats";
import type { Surface } from "@features/tube/surface";

import { context2d, surfaceToBlob } from "@features/tube/surface";

export type Codec = {
  encode: (pixels: ImageData) => Promise<ArrayBuffer>;
  reset: () => Promise<unknown>;
};

export type Codecs = Partial<Record<ImageType, () => Promise<Codec>>>;

export const CODECS: Codecs = {
  "image/avif": async () => {
    const { default: encode, init } = await import("@jsquash/avif/encode");
    return { encode: (pixels) => encode(pixels, { quality: 75, speed: 8 }), reset: () => init() };
  },
  "image/jxl": async () => {
    const { default: encode, init } = await import("@jsquash/jxl/encode");
    return { encode: (pixels) => encode(pixels, { quality: 90, effort: 3 }), reset: () => init() };
  },
};

export function hasCodec(type: ImageType): boolean {
  return typeof WebAssembly === "object" && type in CODECS;
}

async function encodeWith(codec: Codec, surface: Surface): Promise<ArrayBuffer> {
  const context = context2d(surface, true);
  if (!context) throw new Error("The image could not be read");
  const pixels = context.getImageData(0, 0, surface.width, surface.height);
  try {
    return await codec.encode(pixels);
  } catch (error) {
    await codec.reset().catch(() => undefined);
    throw error;
  }
}

export async function encodeImage(
  surface: Surface,
  type: ImageType,
  codecs: Codecs = CODECS,
): Promise<Blob | null> {
  const native = await surfaceToBlob(surface, type);
  const load = codecs[type];
  if (native || !load) return native;
  return new Blob([await encodeWith(await load(), surface)], { type });
}
