import type { Size } from "@features/tube/surface";

export type SourceKind = "still" | "video";

export type SourceInfo =
  | ({ kind: "still" } & Size)
  | ({ kind: "video"; duration: number; time: number } & Size);

export function sourceKind(file: Blob | null | undefined): SourceKind | null {
  if (file?.type.startsWith("image/")) return "still";
  return file?.type.startsWith("video/") ? "video" : null;
}
