import type { Surface } from "@features/tube/surface";

import { hasCodec } from "@features/tube/encoders";
import { documentSurface, surfaceToBlob } from "@features/tube/surface";

export const FORMATS = [
  { type: "image/png", label: "PNG", extension: "png" },
  { type: "image/jpeg", label: "JPEG", extension: "jpg" },
  { type: "image/webp", label: "WebP", extension: "webp" },
  { type: "image/avif", label: "AVIF", extension: "avif" },
  { type: "image/jxl", label: "JXL", extension: "jxl" },
] as const;

export type ImageType = (typeof FORMATS)[number]["type"];

export const DEFAULT_TYPE: ImageType = "image/png";

export function formatFor(type: string) {
  return FORMATS.find((format) => format.type === type) ?? FORMATS[0];
}

export async function supportedTypes(
  encode: (surface: Surface, type: ImageType) => Promise<Blob | null> = surfaceToBlob,
  createSurface: () => Surface = () => documentSurface(1, 1),
  bundled: (type: ImageType) => boolean = hasCodec,
): Promise<ImageType[]> {
  const probes = FORMATS.map(async ({ type }) => {
    if (bundled(type)) return type;
    try {
      return (await encode(createSurface(), type)) ? type : undefined;
    } catch {
      return undefined;
    }
  });
  return (await Promise.all(probes)).filter((type) => type !== undefined);
}
