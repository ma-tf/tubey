import type { OpenVideo } from "@features/tube/video";

import { VideoError, presentedSpan } from "@features/tube/video";
import { openVideoInput } from "@features/tube/video-input";
import { VideoSampleSink } from "mediabunny";

export const openVideoFile: OpenVideo = async (file) => {
  const { input, track } = await openVideoInput(file);
  try {
    if (!(await track.canDecode())) {
      const codec = (await track.getCodec()) ?? "unknown";
      throw new VideoError("undecodable", `This browser cannot decode the ${codec} codec`);
    }
    const { start, duration } = presentedSpan(
      await track.getFirstTimestamp(),
      await track.computeDuration(),
    );
    const width = await track.getDisplayWidth();
    const height = await track.getDisplayHeight();
    const sink = new VideoSampleSink(track);

    return {
      width,
      height,
      duration,
      frameAt: async (time) => {
        const offset = Math.min(Math.max(time, 0), duration);
        const sample = (await sink.getSample(start + offset)) ?? (await sink.getSample(start));
        if (!sample) throw new Error("The video has no frame to show");
        try {
          const surface = new OffscreenCanvas(sample.displayWidth, sample.displayHeight);
          const context = surface.getContext("2d");
          if (!context) throw new Error("The frame could not be drawn");
          sample.draw(context, 0, 0);
          return surface.transferToImageBitmap();
        } finally {
          sample.close();
        }
      },
      close: () => input.dispose(),
    };
  } catch (error) {
    input.dispose();
    throw error;
  }
};
