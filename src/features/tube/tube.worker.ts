import type { TubeRequest } from "@features/tube/protocol";
import type { OpenRenderPool } from "@features/tube/render-pool";
import type { OpenVideo } from "@features/tube/video";
import type { ExportVideo, ProbeVideo } from "@features/tube/video-export";

import { exportFiles, sweepExportFiles } from "@features/tube/export-files";
import {
  createRenderPool,
  renderWorkerCount,
  workersWithinMemory,
} from "@features/tube/render-pool";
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
  if (typeof VideoEncoder === "undefined") return "no-encoder";
  const { probeVideoFile } = await import("@features/tube/video-encoder");
  return probeVideoFile(source, size);
};

const renderPool: OpenRenderPool = async (grain, memory) => {
  if (typeof Worker === "undefined") return null;
  const count = workersWithinMemory(renderWorkerCount(navigator.hardwareConcurrency), memory);
  if (count < 2) return null;
  const copies = grain ? Array.from({ length: count }, () => createImageBitmap(grain)) : [];
  return createRenderPool(
    count,
    () => new Worker(new URL("./render.worker.ts", import.meta.url), { type: "module" }),
    await Promise.all(copies),
  );
};

const handle = createTubeRenderer((reply) => postMessage(reply), offscreenSurface, {
  openVideo,
  exportVideo,
  probeVideo,
  files: exportFiles,
  renderPool,
});

void sweepExportFiles().catch(() => undefined);

addEventListener("message", (event: MessageEvent<TubeRequest>) => {
  void handle(event.data);
});
