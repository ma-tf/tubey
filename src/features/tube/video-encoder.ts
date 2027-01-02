import type {
  ExportVideo,
  ProbeVideo,
  VideoExportJob,
  VideoFormat,
} from "@features/tube/video-export";
import type { ConversionVideoOptions, Input, InputVideoTrack, StreamTargetChunk } from "mediabunny";

import { frameWindow } from "@features/tube/frame-window";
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
  NullTarget,
  Output,
  Quality,
  StreamTarget,
  VideoSample,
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

type Process = NonNullable<ConversionVideoOptions["process"]>;

type TrackFrames = { process: Process; finish: () => Promise<void>; stop: () => void };

type TreatedTrack = {
  input: Input;
  track: InputVideoTrack;
  codec: VideoFormat["codec"];
  options: ConversionVideoOptions;
};

const outputFormat = (codec: VideoFormat["codec"]) =>
  codec === "avc" ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat();

const onlyTrack =
  (track: InputVideoTrack, options: ConversionVideoOptions) => (candidate: InputVideoTrack) =>
    candidate.id === track.id ? options : { discard: true };

function inThreadFrames(job: Extract<VideoExportJob, { rendering: "in-thread" }>): TrackFrames {
  const paint = framePainter();
  return {
    process: (sample) => job.treat(paint(sample), sample.timestamp),
    finish: () => Promise.resolve(),
    stop: () => undefined,
  };
}

async function pooledFrames(
  job: Extract<VideoExportJob, { rendering: "pooled" }>,
  { input, track, codec, options }: TreatedTrack,
): Promise<TrackFrames> {
  const window = frameWindow<VideoFrame>(job.maxFramesInFlight);
  const paint = framePainter();
  const ahead = await Conversion.init({
    input,
    output: new Output({ format: outputFormat(codec), target: new NullTarget() }),
    showWarnings: false,
    ...conversionTiming(),
    audio: { discard: true },
    video: onlyTrack(track, {
      ...options,
      process: async (sample) => {
        await window.add(sample.timestamp, job.treat(paint(sample), sample.timestamp));
        return null;
      },
    }),
  });
  if (!ahead.isValid) throw new Error("This video cannot be exported in this browser");
  let reading: Promise<void> | undefined;
  let stopped = false;
  return {
    process: async (sample) => {
      reading ??= ahead.execute().then(window.end, window.fail);
      const { timestamp, duration } = sample;
      return new VideoSample(await window.take(timestamp), { timestamp, duration });
    },
    finish: async () => {
      window.finish();
      await reading;
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      window.discard();
      void ahead.cancel().catch(() => undefined);
    },
  };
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

export const exportVideoFile: ExportVideo = async (job) => {
  const { source, size, file, signal, onProgress } = job;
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

    const options = { ...treatedTrackOptions(format.codec, size), quality };
    const frames =
      job.rendering === "pooled"
        ? await pooledFrames(job, { input, track, codec: format.codec, options })
        : inThreadFrames(job);
    const writable = new WritableStream<StreamTargetChunk>({
      write: (chunk) => file.write(chunk.data, chunk.position),
    });
    const output = new Output({
      format: outputFormat(format.codec),
      target: new StreamTarget(writable, { chunked: true, chunkSize: CHUNK_SIZE }),
    });
    const conversion = await Conversion.init({
      input,
      output,
      showWarnings: false,
      ...conversionTiming(),
      audio: (candidate) => (candidate.id === audio?.id ? {} : { discard: true }),
      video: onlyTrack(track, { ...options, process: frames.process }),
    });
    if (!conversion.isValid) throw new Error("This video cannot be exported in this browser");
    const sound = exportSound(
      audio && {
        kept: conversion.utilizedTracks.some((used) => used.id === audio.id),
        copied: output.tracks.some((made) => made.source instanceof EncodedAudioPacketSource),
      },
    );
    const cancel = () => {
      frames.stop();
      void conversion.cancel().catch(() => undefined);
    };
    signal.addEventListener("abort", cancel);
    conversion.onProgress = onProgress;
    try {
      signal.throwIfAborted();
      await conversion.execute();
      await frames.finish();
    } finally {
      signal.removeEventListener("abort", cancel);
      frames.stop();
    }
    return sound ? { ...format, sound } : format;
  } finally {
    input.dispose();
  }
};
