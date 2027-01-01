import type { ExportVideo } from "@features/tube/video-export";
import type { StreamTargetChunk } from "mediabunny";

import { SizeError } from "@features/tube/render";
import { chooseVideoFormat, videoBitrate } from "@features/tube/video-export";
import {
  BlobSource,
  Conversion,
  Input,
  MATROSKA,
  MP4,
  Mp4OutputFormat,
  Output,
  QTFF,
  Quality,
  StreamTarget,
  WEBM,
  WebMOutputFormat,
  canEncodeVideo,
} from "mediabunny";

const CHUNK_SIZE = 2 ** 22;

export const exportVideoFile: ExportVideo = async ({
  source,
  size,
  treat,
  file,
  signal,
  onProgress,
}) => {
  const input = new Input({ formats: [MP4, QTFF, WEBM, MATROSKA], source: new BlobSource(source) });
  try {
    const [track] = await input.getVideoTracks();
    if (!track) throw new Error("The file has no video track");
    const { bestGuessFrameRate } = await track.computeFrameRateMetrics();
    const bitrate = videoBitrate(size.width, size.height, bestGuessFrameRate);
    const quality = new Quality({ bitrate });
    const format = await chooseVideoFormat((codec) => canEncodeVideo(codec, { ...size, quality }));
    if (!format) {
      if ((await canEncodeVideo("avc")) || (await canEncodeVideo("vp9")))
        throw new SizeError("No video encoder accepts this size");
      throw new Error("This browser cannot encode H.264 or VP9 video");
    }

    const surface = new OffscreenCanvas(1, 1);
    const context = surface.getContext("2d");
    if (!context) throw new Error("The frame could not be drawn");
    const writable = new WritableStream<StreamTargetChunk>({
      write: (chunk) => file.write(chunk.data, chunk.position),
    });
    const output = new Output({
      format:
        format.codec === "avc" ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat(),
      target: new StreamTarget(writable, { chunked: true, chunkSize: CHUNK_SIZE }),
    });
    const conversion = await Conversion.init({
      input,
      output,
      showWarnings: false,
      trim: { start: 0 },
      audio: { discard: true },
      video: (candidate) =>
        candidate.id === track.id
          ? {
              codec: format.codec,
              quality,
              forceTranscode: true,
              processedWidth: size.width,
              processedHeight: size.height,
              process: (sample) => {
                if (surface.width !== sample.displayWidth) surface.width = sample.displayWidth;
                if (surface.height !== sample.displayHeight) surface.height = sample.displayHeight;
                sample.draw(context, 0, 0);
                return treat(surface.transferToImageBitmap()) as Promise<OffscreenCanvas>;
              },
            }
          : { discard: true },
    });
    if (!conversion.isValid) throw new Error("This video cannot be exported in this browser");
    const cancel = () => void conversion.cancel().catch(() => undefined);
    signal.addEventListener("abort", cancel);
    conversion.onProgress = onProgress;
    try {
      signal.throwIfAborted();
      await conversion.execute();
    } finally {
      signal.removeEventListener("abort", cancel);
    }
    return format;
  } finally {
    input.dispose();
  }
};
