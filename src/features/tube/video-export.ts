import type { ExportSize } from "@features/tube/limits";
import type { Surface } from "@features/tube/surface";

import { fits } from "@features/tube/limits";
import { RESOLUTIONS, exportSize, type Resolution } from "@features/tube/render";
import { PRESENTATION_START } from "@features/tube/video";

export const VIDEO_FORMATS = [
  { type: "video/mp4", extension: "mp4", codec: "avc" },
  { type: "video/webm", extension: "webm", codec: "vp9" },
] as const;

export type VideoFormat = (typeof VIDEO_FORMATS)[number];

type VideoCodecName = VideoFormat["codec"];

export type ExportFile = {
  name: string;
  write: (data: Uint8Array<ArrayBuffer>, position: number) => void;
  close: () => void;
};

export type ExportFiles = {
  create: () => Promise<ExportFile>;
  read: (name: string, type: string) => Promise<Blob>;
  remove: (name: string) => Promise<void>;
};

type VideoExportShared = {
  source: Blob;
  size: ExportSize;
  file: ExportFile;
  signal: AbortSignal;
  onProgress: (progress: number) => void;
};

type TreatFrame<Treated> = (frame: ImageBitmap, time: number) => Promise<Treated>;

export type VideoExportJob = VideoExportShared &
  (
    | { rendering: "in-thread"; treat: TreatFrame<Surface> }
    | { rendering: "pooled"; treat: TreatFrame<VideoFrame>; maxFramesInFlight: number }
  );

export type ExportSound = "copied" | "re-encoded" | "dropped";

export type VideoExportResult = VideoFormat & { sound?: ExportSound };

export function exportSound(
  audio: { kept: boolean; copied: boolean } | null,
): ExportSound | undefined {
  if (!audio) return undefined;
  if (!audio.kept) return "dropped";
  return audio.copied ? "copied" : "re-encoded";
}

export function conversionTiming() {
  return { trim: { start: PRESENTATION_START } };
}

export function treatedTrackOptions(codec: VideoCodecName, size: ExportSize) {
  return {
    codec,
    forceTranscode: true,
    processedWidth: size.width,
    processedHeight: size.height,
  };
}

export type ExportVideo = (job: VideoExportJob) => Promise<VideoExportResult>;

export type EncoderAnswer = "accepted" | "rejected" | "no-encoder";

export type ProbeVideo = (source: Blob, size: ExportSize) => Promise<EncoderAnswer>;

export type VideoChoice = {
  id: Resolution["id"];
  size: ExportSize;
  encoder: EncoderAnswer | "pending";
};

export type FramesDone = { at: number; frames: number };

const BITS_PER_PIXEL = 0.2;
const DEFAULT_FRAME_RATE = 30;
const MAX_FRAME_RATE = 60;
const MIN_BITRATE = 1_000_000;
const MAX_BITRATE = 80_000_000;
const MIN_TIMED_FRAMES = 20;

export async function chooseVideoFormat(
  canEncode: (codec: VideoCodecName) => Promise<boolean>,
): Promise<VideoFormat | null> {
  for (const format of VIDEO_FORMATS) {
    if (await canEncode(format.codec)) return format;
  }
  return null;
}

export function videoFormatFor(type: string): VideoFormat | undefined {
  return VIDEO_FORMATS.find((format) => format.type === type);
}

export function videoBitrate(width: number, height: number, frameRate: number): number {
  const known = Number.isFinite(frameRate) && frameRate > 0 ? frameRate : DEFAULT_FRAME_RATE;
  const bits = width * height * Math.min(known, MAX_FRAME_RATE) * BITS_PER_PIXEL;
  return Math.min(MAX_BITRATE, Math.max(MIN_BITRATE, Math.round(bits)));
}

export function evenSize(size: ExportSize): ExportSize {
  const even = (side: number) => Math.max(2, Math.round(side / 2) * 2);
  return { width: even(size.width), height: even(size.height) };
}

export function videoChoices(
  width: number,
  height: number,
  limit: ExportSize,
  answered: (size: ExportSize) => EncoderAnswer | undefined,
): VideoChoice[] {
  return RESOLUTIONS.map(({ id, scale }) => {
    const scaled = exportSize(width, height, scale);
    const size = evenSize(scaled);
    const encoder = fits(scaled, limit) ? (answered(size) ?? "pending") : "rejected";
    return { id, size, encoder };
  });
}

export function choiceFor(
  choices: readonly VideoChoice[] | null | undefined,
  resolution: Resolution,
): VideoChoice | undefined {
  return choices?.find((choice) => choice.id === resolution.id);
}

export function lacksEncoder(choices: readonly VideoChoice[] | null | undefined): boolean {
  return choices?.some((choice) => choice.encoder === "no-encoder") ?? false;
}

export function maxVideoExport(choices: readonly VideoChoice[]): ExportSize | null {
  return choices.find((choice) => choice.encoder === "accepted")?.size ?? null;
}

export function acceptedResolution(
  choices: readonly VideoChoice[],
  wanted: Resolution,
): Resolution {
  const at = choices.findIndex((choice) => choice.id === wanted.id);
  const asked = choices[at]?.encoder;
  if (asked !== "rejected" && asked !== "no-encoder") return wanted;
  const smaller = choices.slice(at + 1).find((choice) => choice.encoder === "accepted");
  return RESOLUTIONS.find((option) => option.id === smaller?.id) ?? wanted;
}

type Remembered<Key, Value> = {
  get: (key: Key) => Promise<Value> | undefined;
  set: (key: Key, value: Promise<Value>) => unknown;
  delete: (key: Key) => unknown;
};

export function remembered<Key, Value>(
  known: Remembered<Key, Value>,
  key: Key,
  find: () => Promise<Value>,
): Promise<Value> {
  let value = known.get(key);
  if (!value) {
    value = find();
    known.set(key, value);
    value.catch(() => known.delete(key));
  }
  return value;
}

export function rememberFormats(
  canEncode: (codec: VideoCodecName, size: ExportSize, bitrate: number) => Promise<boolean>,
) {
  const known = new Map<string, Promise<VideoFormat | null>>();
  return (size: ExportSize, bitrate: number): Promise<VideoFormat | null> =>
    remembered(known, `${size.width}x${size.height}@${bitrate}`, () =>
      chooseVideoFormat((codec) => canEncode(codec, size, bitrate)),
    );
}

export function timeRemaining(
  first: FramesDone,
  latest: FramesDone & { progress: number },
): number | null {
  const timed = latest.frames - first.frames;
  if (timed < MIN_TIMED_FRAMES || !(latest.progress > 0)) return null;
  const left = latest.frames / Math.min(1, latest.progress) - latest.frames;
  return (((latest.at - first.at) / timed) * left) / 1000;
}
