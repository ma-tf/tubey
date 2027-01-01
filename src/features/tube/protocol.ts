import type { ImageType } from "@features/tube/formats";
import type { JobKind } from "@features/tube/jobs";
import type { SourceKind } from "@features/tube/source";
import type { Surface } from "@features/tube/surface";

export type RenderSize = { width: number; height: number; unit: number };

export type TubeRequest =
  | { type: "warm" }
  | { type: "attach"; canvas: Surface }
  | { type: "load"; job: number; file: Blob }
  | { type: "render"; job: number; size: RenderSize }
  | { type: "export"; job: number; size: RenderSize; format: ImageType }
  | { type: "clear"; job: number };

export type TubeReply =
  | { type: "loaded"; job: number; kind: SourceKind; width: number; height: number }
  | { type: "rendered"; job: number }
  | { type: "exported"; job: number; blob: Blob }
  | { type: "failed"; job: number; kind: JobKind; message: string; reason?: "size" };

const REPLY_TYPES = new Set(["loaded", "rendered", "exported", "failed"]);

export function isTubeReply(data: unknown): data is TubeReply {
  if (typeof data !== "object" || data === null) return false;
  const { type, job } = data as { type?: unknown; job?: unknown };
  return typeof type === "string" && REPLY_TYPES.has(type) && typeof job === "number";
}

export function replyKind(reply: TubeReply): JobKind {
  if (reply.type === "failed") return reply.kind;
  return reply.type === "exported" ? "export" : "screen";
}
