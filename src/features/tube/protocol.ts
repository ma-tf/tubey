import type { ImageType } from "@features/tube/formats";
import type { JobKind } from "@features/tube/jobs";
import type { ExportSize } from "@features/tube/limits";
import type { SourceInfo } from "@features/tube/source";
import type { Stages } from "@features/tube/stages";
import type { Surface } from "@features/tube/surface";
import type { VideoFailure } from "@features/tube/video";
import type { EncoderAnswer } from "@features/tube/video-export";

export type RenderSize = { width: number; height: number; unit: number };

export type FailureReason = "size" | VideoFailure;

export type TubeRequest =
  | { type: "warm" }
  | { type: "attach"; canvas: Surface; untreated?: Surface }
  | { type: "load"; job: number; file: Blob }
  | { type: "render"; job: number; size: RenderSize; time?: number; stages: Stages }
  | { type: "export"; job: number; size: RenderSize; format: ImageType; stages: Stages }
  | { type: "export-video"; job: number; size: RenderSize; stages: Stages }
  | { type: "probe-video"; job: number; size: ExportSize }
  | { type: "cancel"; job: number }
  | { type: "clear"; job: number };

export type TubeReply =
  | ({ type: "loaded"; job: number } & SourceInfo)
  | { type: "rendered"; job: number }
  | { type: "exported"; job: number; of: "still" | "frame"; blob: Blob }
  | { type: "exported"; job: number; of: "video"; blob: Blob; file: string; silent?: true }
  | { type: "probed"; job: number; size: ExportSize; answer: EncoderAnswer }
  | { type: "progress"; job: number; progress: number; frames: number }
  | { type: "failed"; job: number; kind: JobKind; message: string; reason?: FailureReason };

const REPLY_TYPES = new Set(["loaded", "rendered", "exported", "probed", "progress", "failed"]);

export function isTubeReply(data: unknown): data is TubeReply {
  if (typeof data !== "object" || data === null) return false;
  const { type, job } = data as { type?: unknown; job?: unknown };
  return typeof type === "string" && REPLY_TYPES.has(type) && typeof job === "number";
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function replyKind(reply: TubeReply): JobKind {
  if (reply.type === "failed") return reply.kind;
  return reply.type === "exported" || reply.type === "progress" ? "export" : "screen";
}
