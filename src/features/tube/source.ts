export type SourceKind = "still" | "video";

export type SourceSize = { width: number; height: number };

export type SourceInfo =
  | ({ kind: "still" } & SourceSize)
  | ({ kind: "video"; duration: number; time: number } & SourceSize);

export function sourceKind(file: Blob | null | undefined): SourceKind | null {
  if (file?.type.startsWith("image/")) return "still";
  return file?.type.startsWith("video/") ? "video" : null;
}
