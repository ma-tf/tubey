import type { ExportVideo, ProbeVideo } from "@features/tube/video-export";
import type { InputVideoTrack, StreamTargetChunk } from "mediabunny";

import { SizeError } from "@features/tube/render";
import {
  chooseVideoFormat,
  conversionTiming,
  exportSound,
  rememberFormats,
  remembered,
  treatedTrackOptions,
  videoBitrate,
} from "@features/tube/video-export";
import { framePainter, openVideoInput } from "@features/tube/video-input";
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

const encoders = new Map<"video", Promise<boolean>>();

function encodesVideo(): Promise<boolean> {
  return remembered(encoders, "video", async () => {
    const format = await chooseVideoFormat((codec) => canEncodeVideo(codec));
    return format !== null;
  });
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

export const probeVideoFile: ProbeVideo = async (source, size) => {
  const bitrate = videoBitrate(
    size.width,
    size.height,
    await remembered(frameRates, source, () => readFrameRate(source)),
  );
  if (await formatAt(size, bitrate)) return "accepted";
  return (await encodesVideo()) ? "rejected" : "no-encoder";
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
    const frameRate = await remembered(frameRates, source, () => frameRateOf(track));
    const bitrate = videoBitrate(size.width, size.height, frameRate);
    const quality = new Quality({ bitrate });
    const format = await formatAt(size, bitrate);
    if (!format) {
      if (await encodesVideo()) throw new SizeError("No video encoder accepts this size");
      throw new Error(NO_ENCODER);
    }

    const paint = framePainter();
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
      ...conversionTiming(),
      audio: (candidate) => (candidate.id === audio?.id ? {} : { discard: true }),
      video: (candidate) =>
        candidate.id === track.id
          ? {
              ...treatedTrackOptions(format.codec, size),
              quality,
              process: (sample) =>
                treat(paint(sample), sample.timestamp) as Promise<OffscreenCanvas>,
            }
          : { discard: true },
    });
    if (!conversion.isValid) throw new Error("This video cannot be exported in this browser");
    const sound = exportSound(
      audio && {
        kept: conversion.utilizedTracks.some((used) => used.id === audio.id),
        copied: output.tracks.some((made) => made.source instanceof EncodedAudioPacketSource),
      },
    );
    const cancel = () => void conversion.cancel().catch(() => undefined);
    signal.addEventListener("abort", cancel);
    conversion.onProgress = onProgress;
    try {
      signal.throwIfAborted();
      await conversion.execute();
    } finally {
      signal.removeEventListener("abort", cancel);
    }
    return sound ? { ...format, sound } : format;
  } finally {
    input.dispose();
  }
};
