import type { ExportSound, ExportVideo, ProbeVideo } from "@features/tube/video-export";
import type { InputVideoTrack, StreamTargetChunk } from "mediabunny";

import { SizeError } from "@features/tube/render";
import { PRESENTATION_START } from "@features/tube/video";
import { chooseVideoFormat, rememberFormats, videoBitrate } from "@features/tube/video-export";
import { openVideoInput } from "@features/tube/video-input";
import {
  Conversion,
  EncodedAudioPacketSource,
  Mp4OutputFormat,
  Output,
  Quality,
  StreamTarget,
  WebMOutputFormat,
  canEncodeVideo,
} from "mediabunny";

const CHUNK_SIZE = 2 ** 22;

const formatAt = rememberFormats((codec, size, bitrate) =>
  canEncodeVideo(codec, { ...size, quality: new Quality({ bitrate }) }),
);

const NO_ENCODER = "This browser cannot encode H.264 or VP9 video";

let encodes: Promise<boolean> | undefined;

function encodesVideo(): Promise<boolean> {
  if (encodes) return encodes;
  const asked = chooseVideoFormat((codec) => canEncodeVideo(codec)).then(
    (format) => format !== null,
  );
  encodes = asked;
  asked.catch(() => {
    if (encodes === asked) encodes = undefined;
  });
  return asked;
}

const frameRates = new WeakMap<Blob, Promise<number>>();

async function frameRateOf(track: InputVideoTrack): Promise<number> {
  return (await track.computeFrameRateMetrics()).bestGuessFrameRate;
}

async function readFrameRate(source: Blob): Promise<number> {
  const { input, track } = await openVideoInput(source);
  try {
    return await frameRateOf(track);
  } finally {
    input.dispose();
  }
}

function frameRateFor(source: Blob, read = () => readFrameRate(source)): Promise<number> {
  let frameRate = frameRates.get(source);
  if (!frameRate) {
    frameRate = read();
    frameRates.set(source, frameRate);
    frameRate.catch(() => frameRates.delete(source));
  }
  return frameRate;
}

export const probeVideoFile: ProbeVideo = async (source, size) => {
  const bitrate = videoBitrate(size.width, size.height, await frameRateFor(source));
  if (await formatAt(size, bitrate)) return "accepted";
  return (await encodesVideo()) ? "rejected" : "unavailable";
};

export const exportVideoFile: ExportVideo = async ({
  source,
  size,
  treat,
  file,
  signal,
  onProgress,
}) => {
  const { input, track } = await openVideoInput(source);
  try {
    const audio = await input.getPrimaryAudioTrack();
    const frameRate = await frameRateFor(source, () => frameRateOf(track));
    const bitrate = videoBitrate(size.width, size.height, frameRate);
    const quality = new Quality({ bitrate });
    const format = await formatAt(size, bitrate);
    if (!format) {
      if (await encodesVideo()) throw new SizeError("No video encoder accepts this size");
      throw new Error(NO_ENCODER);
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
      trim: { start: PRESENTATION_START },
      audio: (candidate) => (candidate.id === audio?.id ? {} : { discard: true }),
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
    const kept = conversion.utilizedTracks.some((used) => used.id === audio?.id);
    const copied = output.tracks.some((made) => made.source instanceof EncodedAudioPacketSource);
    const sound: ExportSound = kept ? (copied ? "copied" : "re-encoded") : "dropped";
    const cancel = () => void conversion.cancel().catch(() => undefined);
    signal.addEventListener("abort", cancel);
    conversion.onProgress = onProgress;
    try {
      signal.throwIfAborted();
      await conversion.execute();
    } finally {
      signal.removeEventListener("abort", cancel);
    }
    return audio ? { ...format, sound } : format;
  } finally {
    input.dispose();
  }
};
