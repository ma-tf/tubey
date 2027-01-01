import type { OpenVideo } from "@features/tube/video";

import { VideoError } from "@features/tube/video";
import { BlobSource, Input, MATROSKA, MP4, QTFF, VideoSampleSink, WEBM } from "mediabunny";

export const openVideoFile: OpenVideo = async (file) => {
  const input = new Input({ formats: [MP4, QTFF, WEBM, MATROSKA], source: new BlobSource(file) });
  try {
    if (!(await input.canRead())) throw new Error("The file is not an MP4, WebM or MOV video");
    const [track] = await input.getVideoTracks();
    if (!track) throw new Error("The file has no video track");
    if (!(await track.canDecode())) {
      const codec = (await track.getCodec()) ?? "unknown";
      throw new VideoError("undecodable", `This browser cannot decode the ${codec} codec`);
    }
    const start = await track.getFirstTimestamp();
    const duration = Math.max(0, (await track.computeDuration()) - start);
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
