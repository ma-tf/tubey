import type { TubeRequest } from "@features/tube/protocol";
import type { OpenVideo } from "@features/tube/video";

import { createTubeRenderer } from "@features/tube/renderer";
import { offscreenSurface } from "@features/tube/surface";
import { VideoError } from "@features/tube/video";

const openVideo: OpenVideo = async (file) => {
  if (typeof VideoDecoder === "undefined")
    throw new VideoError("unsupported", "This browser has no WebCodecs video decoder");
  const { openVideoFile } = await import("@features/tube/video-decoder");
  return openVideoFile(file);
};

const handle = createTubeRenderer((reply) => postMessage(reply), offscreenSurface, openVideo);

addEventListener("message", (event: MessageEvent<TubeRequest>) => {
  void handle(event.data);
});
