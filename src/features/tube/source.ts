export type SourceKind = "still" | "video";

export function sourceKind(file: Blob | null | undefined): SourceKind | null {
  return file?.type.startsWith("image/") ? "still" : null;
}
