import type { ExportSize } from "@features/tube/limits";

export type SourceKind = "still" | "video";

export type SourceInfo =
  | ({ kind: "still" } & ExportSize)
  | ({ kind: "video"; duration: number; time: number } & ExportSize);

export function sourceKind(file: Blob | null | undefined): SourceKind | null {
  if (file?.type.startsWith("image/")) return "still";
  return file?.type.startsWith("video/") ? "video" : null;
}
