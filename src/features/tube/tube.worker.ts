import type { TubeRequest } from "@features/tube/protocol";
import type { OpenVideo } from "@features/tube/video";
import type { ExportVideo, ProbeVideo } from "@features/tube/video-export";

import { exportFiles, sweepExportFiles } from "@features/tube/export-files";
import { createTubeRenderer } from "@features/tube/renderer";
import { offscreenSurface } from "@features/tube/surface";
import { VideoError } from "@features/tube/video";

const openVideo: OpenVideo = async (file) => {
  if (typeof VideoDecoder === "undefined")
    throw new VideoError("unsupported", "This browser has no WebCodecs video decoder");
  const { openVideoFile } = await import("@features/tube/video-decoder");
  return openVideoFile(file);
};

const exportVideo: ExportVideo = async (job) => {
  if (typeof VideoEncoder === "undefined")
    throw new Error("This browser has no WebCodecs video encoder");
  const { exportVideoFile } = await import("@features/tube/video-encoder");
  return exportVideoFile(job);
};

const probeVideo: ProbeVideo = async (source, size) => {
  if (typeof VideoEncoder === "undefined")
    throw new Error("This browser has no WebCodecs video encoder");
  const { probeVideoFile } = await import("@features/tube/video-encoder");
  return probeVideoFile(source, size);
};

const handle = createTubeRenderer((reply) => postMessage(reply), offscreenSurface, {
  openVideo,
  exportVideo,
  probeVideo,
  files: exportFiles,
});

void sweepExportFiles().catch(() => undefined);

addEventListener("message", (event: MessageEvent<TubeRequest>) => {
  void handle(event.data);
});
